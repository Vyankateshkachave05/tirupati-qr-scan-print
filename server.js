
require("dotenv").config();

const express = require("express");
const multer = require("multer");
const crypto = require("crypto");
const path = require("path");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");
const admin = require("firebase-admin");
const Razorpay = require("razorpay");
const cloudinary = require("cloudinary").v2;
const { PDFDocument } = require("pdf-lib");

// Firebase Admin - Firestore only
if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.applicationDefault()
  });
}

const db = admin.firestore();

// Cloudinary configuration
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

const app = express();

// CORS: Allow Netlify frontend
const allowedOrigins = [
  "https://tirupatiqrseprint.netlify.app"
];

app.use((req, res, next) => {
  const origin = req.headers.origin;

  if (allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  }

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

// File upload configuration
const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, require("os").tmpdir());
    },
    filename: (req, file, cb) => {
      cb(null, crypto.randomUUID() + path.extname(file.originalname));
    }
  }),
  limits: {
    fileSize: 100 * 1024 * 1024,
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const allowed = [
      "application/pdf",
      "image/jpeg",
      "image/png",
      "image/webp",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ];

    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error("Unsupported file type"));
    }
  }
});
// Razorpay configuration
const razorpay = new Razorpay({
  key_id: process.env.RAZORPAY_KEY_ID,
  key_secret: process.env.RAZORPAY_KEY_SECRET
});

// Middleware

// Middleware
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: [
  "'self'",
  "'unsafe-inline'",
  "https://checkout.razorpay.com",
  "https://cdn.jsdelivr.net"
],
scriptSrcElem: [
  "'self'",
  "'unsafe-inline'",
  "https://checkout.razorpay.com",
  "https://cdn.jsdelivr.net"
],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: [
        "'self'",
        "https://api.razorpay.com",
        "https://checkout.razorpay.com",
        "https://cdn.jsdelivr.net"
      ],
      frameSrc: [
        "'self'",
        "https://api.razorpay.com",
        "https://checkout.razorpay.com"
      ],
      fontSrc: ["'self'", "data:", "https:"]
    }
  },
  crossOriginResourcePolicy: {
    policy: "cross-origin"
  }
}));


app.use("/api", rateLimit({
  windowMs: 60 * 1000,
  limit: 40
}));

app.use(express.static(path.join(__dirname, "public")));

app.use(express.json({
  limit: "1mb",
  verify: (req, res, buf) => {
    if (req.originalUrl === "/api/razorpay-webhook") {
      req.rawBody = Buffer.from(buf);
    }
  }
}));

// Utility functions
function safeText(value, max = 100) {
  return String(value || "").trim().slice(0, max);
}

function safeEqual(a, b) {
  if (!a || !b) return false;

  const aa = Buffer.from(String(a));
  const bb = Buffer.from(String(b));

  return aa.length === bb.length &&
    crypto.timingSafeEqual(aa, bb);
}

// ------------------------------------------
// ADMIN AUTHENTICATION (signed HttpOnly cookie)
// ------------------------------------------
const ADMIN_COOKIE = "tms_admin_session";
const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

function adminSessionSecret() {
  return process.env.ADMIN_SESSION_SECRET || "";
}

function createAdminToken() {
  const expires = Date.now() + ADMIN_SESSION_MS;
  const payload = String(expires);
  const signature = crypto.createHmac("sha256", adminSessionSecret())
    .update(payload).digest("hex");
  return `${payload}.${signature}`;
}

function isAdminAuthenticated(req) {
  const cookieHeader = req.headers.cookie || "";
  const match = cookieHeader.split(";").map(v => v.trim())
    .find(v => v.startsWith(`${ADMIN_COOKIE}=`));
  if (!match || !adminSessionSecret()) return false;
  const token = decodeURIComponent(match.slice(ADMIN_COOKIE.length + 1));
  const [expires, signature] = token.split(".");
  if (!expires || !signature || !/^\d+$/.test(expires) || Number(expires) < Date.now()) return false;
  const expected = crypto.createHmac("sha256", adminSessionSecret())
    .update(expires).digest("hex");
  return safeEqual(signature, expected);
}

function requireAdmin(req, res, next) {
  if (!isAdminAuthenticated(req)) {
    return res.status(401).json({ error: "Admin login required." });
  }
  next();
}

function toIso(value) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return null;
}


function getPrintAmount(settings) {
  const copies = Math.max(
    1,
    Math.min(100, Number(settings.copies) || 1)
  );

  const pages = Math.max(
    1,
    Math.min(500, Number(settings.pages) || 1)
  );

  const sides = settings.sides === "duplexlong" ? "duplexlong" : "simplex";

  const billableSheets = sides === "duplexlong"
    ? Math.ceil(pages / 2)
    : pages;

  const rate = 5; // ₹5 per physical sheet

  return Math.round(billableSheets * copies * rate * 100);
}


// ------------------------------------------
// ------------------------------------------
// 1. UPLOAD DOCUMENT TO CLOUDINARY
// ------------------------------------------

app.post("/api/upload", upload.single("document"), async (req, res) => {
  const tempFilePath = req.file?.path;

  try {
    if (!req.file) {
      return res.status(400).json({
        error: "Please select a document."
      });
    }

    const orderId = crypto.randomUUID();

   
    const fileName = safeText(
      req.file.originalname,
      180
    );

    const isPdf =
      req.file.mimetype === "application/pdf" ||
      /\.pdf$/i.test(fileName);

    let actualPages = 1;

    if (isPdf) {
      try {
        const pdfBytes = await require("fs").promises.readFile(
          req.file.path
        );

        const pdfDoc = await PDFDocument.load(pdfBytes);

        actualPages = pdfDoc.getPageCount();

        if (actualPages < 1 || actualPages > 500) {
          return res.status(400).json({
            error: "PDF must contain between 1 and 500 pages."
          });
        }
      } catch (pdfError) {
        return res.status(400).json({
          error: "Invalid or password-protected PDF."
        });
      }
    }

    const result = await cloudinary.uploader.upload(
      req.file.path,

      {
        folder: "tirupati-qr-print",
        public_id: orderId,
        resource_type: "auto",
        type: "authenticated",
        overwrite: false,
        use_filename: false,
      }
    );
    await db.collection("printUploads").doc(orderId).set({
      orderId,
      publicId: result.public_id,
      resourceType: result.resource_type,
      isPdf,
      pages: actualPages,
      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    res.json({
      orderId,
      publicId: result.public_id,
      resourceType: result.resource_type,
      format: result.format ||
        path.extname(fileName).replace(".", "").toLowerCase(),
      fileName,
      mimeType: req.file.mimetype,
      size: req.file.size,
      isPdf,
      pages: actualPages
    });


  } catch (error) {
    console.error("Cloudinary upload error:", error);

    res.status(500).json({
      error: "Upload failed. Please try again."
    });

  } finally {
    if (tempFilePath) {
      try {
        await require("fs").promises.unlink(tempFilePath);
      } catch (cleanupError) {
        console.error("Temporary file cleanup error:", cleanupError.message);
      }
    }
  }
});

// ------------------------------------------
// ------------------------------------------
// 2. CREATE RAZORPAY PAYMENT ORDER
// ------------------------------------------

app.post("/api/create-order", async (req, res) => {
  try {
    const {
      orderId,
      publicId,
      resourceType,
      format,
      fileName,
      settings,
      customer
    } = req.body || {};

    // Validate document reference
    if (
      !orderId ||
      !/^[0-9a-f-]{36}$/i.test(orderId) ||
      publicId !== `tirupati-qr-print/${orderId}` ||
      !["image", "raw"].includes(resourceType)
    ) {
      return res.status(400).json({
        error: "Invalid uploaded document reference."
      });
    }

    // Verify authenticated Cloudinary asset

    // Verify server-recorded upload and PDF page count
    const uploadSnap = await db.collection("printUploads")
      .doc(orderId)
      .get();

    if (!uploadSnap.exists) {
      return res.status(400).json({
        error: "Upload not verified. Please upload the document again."
      });
    }

    const uploadData = uploadSnap.data();

    if (
      uploadData.publicId !== publicId ||
      uploadData.resourceType !== resourceType
    ) {
      return res.status(400).json({
        error: "Uploaded document reference mismatch."
      });
    }

    if (
      uploadData.isPdf &&
      (
        !Number.isInteger(uploadData.pages) ||
        uploadData.pages < 1 ||
        uploadData.pages > 500
      )
    ) {
      return res.status(400).json({
        error: "PDF page count is invalid. Please upload again."
      });
    }


    try {
      await cloudinary.api.resource(publicId, {
        resource_type: resourceType,
        type: "authenticated"
      });
    } catch (error) {
      console.error("Cloudinary verification error:", error);

      return res.status(404).json({
        error: "Uploaded document not found."
      });
    }

    // Validate print settings
    const cleanSettings = {
      copies: Math.max(
        1,
        Math.min(100, Number(settings?.copies) || 1)
      ),

   
      pages: uploadData.isPdf
        ? Math.max(1, Math.min(500, Number(uploadData.pages) || 1))
        : Math.max(1, Math.min(500, Number(settings?.pages) || 1)),


      paper: ["A4", "A5", "Legal"].includes(settings?.paper)
        ? settings.paper
        : "A4",

      color: "bw",

      sides: settings?.sides === "duplexlong"
        ? "duplexlong"
        : "simplex",

            orientation: settings?.orientation === "landscape"
        ? "landscape"
        : "portrait"
    };

    const amount = getPrintAmount(cleanSettings);

    // Create Razorpay order
    const rpOrder = await razorpay.orders.create({
      amount,
      currency: "INR",
      receipt: `tms_${orderId.slice(0, 20)}`,
      notes: {
        orderId,
        fileName: safeText(fileName, 180)
      }
    });

    // Save order in Firestore
    await db.collection("printOrders").doc(orderId).set({
      orderId,

      publicId,
      resourceType,
      format: safeText(format, 20),

      fileName: safeText(fileName, 180),

      customer: {
        name: safeText(customer?.name, 80),
        mobile: safeText(customer?.mobile, 10)
      },

      settings: cleanSettings,

      amountPaise: amount,
      amountRupees: amount / 100,
      currency: "INR",

      razorpayOrderId: rpOrder.id,

      paymentStatus: "created",
      printStatus: "waiting_payment",

      createdAt: admin.firestore.FieldValue.serverTimestamp()
    });

    res.json({
      keyId: process.env.RAZORPAY_KEY_ID,
      razorpayOrderId: rpOrder.id,
      amount,
      currency: "INR",
      orderId
    });

   } catch (error) {
    console.error("Create order error:", {
      message: error.message,
      code: error.code,
      statusCode: error.statusCode,
      description: error.error?.description
    });

    res.status(500).json({
      error: error.error?.description || error.message || "Could not create payment order."
    });
  }
});

// ------------------------------------------
// 3. RAZORPAY WEBHOOK
// ------------------------------------------

app.post("/api/razorpay-webhook", async (req, res) => {
  try {
    const signature = req.headers["x-razorpay-signature"];

    if (!req.rawBody || !signature) {
      return res.status(400).send("Invalid webhook request");
    }

    const expected = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(req.rawBody)
      .digest("hex");

    if (!safeEqual(signature, expected)) {
      return res.status(400).send("Invalid webhook signature");
    }

    const event = req.body;

    if (event.event === "order.paid") {
      const rpOrderId = event.payload?.order?.entity?.id;

      if (!rpOrderId) {
        return res.status(400).send("Missing Razorpay order ID");
      }

      const snap = await db.collection("printOrders")
        .where("razorpayOrderId", "==", rpOrderId)
        .limit(1)
        .get();

      if (!snap.empty) {
        const orderDoc = snap.docs[0];
        const order = orderDoc.data();

        await db.runTransaction(async (tx) => {
          const fresh = await tx.get(orderDoc.ref);

          if (fresh.data()?.paymentStatus === "paid") {
            return;
          }

          tx.update(orderDoc.ref, {
            paymentStatus: "paid",
            printStatus: "queued",
            paidAt: admin.firestore.FieldValue.serverTimestamp()
          });

          tx.set(
            db.collection("printJobs").doc(order.orderId),
            {
              orderId: order.orderId,

              publicId: order.publicId,
              resourceType: order.resourceType,
              format: order.format,

              fileName: order.fileName,
              settings: order.settings,

              status: "queued",

              createdAt: admin.firestore.FieldValue.serverTimestamp()
            }
          );
        });
      }
    }

    res.json({
      received: true
    });

  } catch (error) {
    console.error("Webhook error:", error);

    res.status(500).send("Webhook processing failed");
  }
});

// ------------------------------------------
// 4. PRINT AGENT - NEXT JOB
// ------------------------------------------

app.get("/api/agent/next-job", async (req, res) => {
  try {
    if (
      !safeEqual(
        req.headers["x-agent-token"],
        process.env.PRINT_AGENT_TOKEN || ""
      )
    ) {
      return res.status(401).json({
        error: "Unauthorized"
      });
    }

    const snap = await db.collection("printJobs")
      .where("status", "==", "queued")
      .orderBy("createdAt", "asc")
      .limit(1)
      .get();

    if (snap.empty) {
      return res.json({
        job: null
      });
    }

    const doc = snap.docs[0];
    const job = doc.data();

    // Generate short-lived authenticated download URL
    const url = cloudinary.utils.private_download_url(
      job.publicId,
      job.format,
      {
        resource_type: job.resourceType,
        type: "authenticated",
        expires_at: Math.floor(Date.now() / 1000) + 300
      }
    );

    await doc.ref.update({
      status: "printing",
      startedAt: admin.firestore.FieldValue.serverTimestamp()
    });

    res.json({
      job: {
        ...job,
        downloadUrl: url
      }
    });

  } catch (error) {
    console.error("Next job error:", error);

    res.status(500).json({
      error: "Could not retrieve print job."
    });
  }
});

// ------------------------------------------
// 5. PRINT AGENT - JOB RESULT
// ------------------------------------------

app.post("/api/agent/job-result", async (req, res) => {
  try {
    if (
      !safeEqual(
        req.headers["x-agent-token"],
        process.env.PRINT_AGENT_TOKEN || ""
      )
    ) {
      return res.status(401).json({
        error: "Unauthorized"
      });
    }

    const {
      orderId,
      success,
      message
    } = req.body || {};

    if (!orderId) {
      return res.status(400).json({
        error: "Missing orderId"
      });
    }

    const status = success ? "completed" : "failed";

    await db.collection("printJobs").doc(orderId).set({
      status,
      message: safeText(message, 300),
      finishedAt: admin.firestore.FieldValue.serverTimestamp()
    }, {
      merge: true
    });

    await db.collection("printOrders").doc(orderId).set({
      printStatus: status,
      printMessage: safeText(message, 300),
      updatedAt: admin.firestore.FieldValue.serverTimestamp()
    }, {
      merge: true
    });

    res.json({
      ok: true
    });

  } catch (error) {
    console.error("Job result error:", error);

    res.status(500).json({
      error: "Could not update print result."
    });
  }
});

// ------------------------------------------
// ADMIN DASHBOARD ROUTES
// ------------------------------------------
app.post("/api/admin/login", async (req, res) => {
  try {
    const configuredAdminId = process.env.ADMIN_ID || "";
    const configuredPassword = process.env.ADMIN_PASSWORD || "";

    if (!configuredAdminId || !configuredPassword || !adminSessionSecret()) {
      return res.status(503).json({
        error: "Admin setup incomplete. Set ADMIN_ID, ADMIN_PASSWORD and ADMIN_SESSION_SECRET."
      });
    }

    const adminId = String(req.body?.adminId || "").trim();
    const password = String(req.body?.password || "");

    if (!safeEqual(adminId, configuredAdminId) ||
        !safeEqual(password, configuredPassword)) {
      return res.status(401).json({
        error: "चुकीचा Admin ID किंवा Password."
      });
    }

    const secureCookie = process.env.ADMIN_COOKIE_SECURE === "true";
    res.setHeader("Set-Cookie", `${ADMIN_COOKIE}=${encodeURIComponent(createAdminToken())}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${secureCookie ? "; Secure" : ""}`);

    return res.json({ ok: true });
  } catch (error) {
    console.error("Admin login error:", error.message);
    return res.status(500).json({ error: "Login failed." });
  }
});

app.post("/api/admin/logout", (req, res) => {
  res.setHeader("Set-Cookie", `${ADMIN_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${process.env.ADMIN_COOKIE_SECURE === "true" ? "; Secure" : ""}`);
  res.json({ ok: true });
});

app.get("/api/admin/me", requireAdmin, (req, res) => res.json({ authenticated: true }));

app.post("/api/admin/retry-print", requireAdmin, async (req, res) => {
  try {
    const orderId = String(req.body?.orderId || "").trim();

    if (!orderId) {
      return res.status(400).json({ error: "Missing orderId" });
    }

    const orderRef = db.collection("printOrders").doc(orderId);
    const orderSnap = await orderRef.get();

    if (!orderSnap.exists) {
      return res.status(404).json({ error: "Order not found." });
    }

    const order = orderSnap.data();

    if (order.paymentStatus !== "paid") {
      return res.status(403).json({ error: "Only paid orders can be printed." });
    }

    if (order.printStatus !== "failed") {
      return res.status(409).json({ error: "Only failed orders can be retried." });
    }

    if (!order.publicId || !order.resourceType || !order.format) {
      return res.status(400).json({ error: "Print file information is missing." });
    }

    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(orderRef);

      if (!fresh.exists || fresh.data().paymentStatus !== "paid" ||
          fresh.data().printStatus !== "failed") {
        throw new Error("Order status changed. Refresh dashboard.");
      }

      tx.set(db.collection("printJobs").doc(orderId), {
        orderId,
        publicId: order.publicId,
        resourceType: order.resourceType,
        format: order.format,
        fileName: order.fileName,
        settings: order.settings,
        status: "queued",
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
        message: "Retry queued by admin"
      });

      tx.update(orderRef, {
        printStatus: "queued",
        printMessage: "Retry queued by admin",
        updatedAt: admin.firestore.FieldValue.serverTimestamp()
      });
    });

    res.json({ ok: true, message: "Order added to print queue." });

  } catch (error) {
    console.error("Admin retry print error:", error);
    res.status(500).json({ error: error.message || "Could not retry print." });
  }
});
app.get("/api/admin/data", requireAdmin, async (req, res) => {
  try {
    const ordersRef = db.collection("printOrders");
    const [allCount, paidCount, queuedCount, completedCount, failedCount, recentSnap, jobsSnap] = await Promise.all([
      ordersRef.count().get(),
      ordersRef.where("paymentStatus", "==", "paid").count().get(),
      ordersRef.where("printStatus", "==", "queued").count().get(),
      ordersRef.where("printStatus", "==", "completed").count().get(),
      ordersRef.where("printStatus", "==", "failed").count().get(),
      ordersRef.orderBy("createdAt", "desc").limit(100).get(),
      db.collection("printJobs").orderBy("createdAt", "desc").limit(12).get()
    ]);

    let revenuePaise = 0;
    try {
      const revenueSnap = await ordersRef.where("paymentStatus", "==", "paid")
        .aggregate({ total: admin.firestore.AggregateField.sum("amountPaise") }).get();
      revenuePaise = Number(revenueSnap.data().total || 0);
    } catch (aggregateError) {
      console.warn("Revenue aggregate unavailable; using recent paid orders:", aggregateError.message);
      const paidRecent = await ordersRef.where("paymentStatus", "==", "paid").limit(500).get();
      revenuePaise = paidRecent.docs.reduce((sum, d) => sum + Number(d.data().amountPaise || 0), 0);
    }

    const orders = recentSnap.docs.map(doc => {
      const d = doc.data();
      return {
        orderId: doc.id,
        customerName: d.customer?.name || "—",
        mobile: d.customer?.mobile || "—",
        fileName: d.fileName || "—",
        amountRupees: Number(d.amountRupees ?? (Number(d.amountPaise || 0) / 100)),
        paymentStatus: d.paymentStatus || "unknown",
        printStatus: d.printStatus || "unknown",
        pages: Number(d.settings?.pages || 1),
        copies: Number(d.settings?.copies || 1),
        createdAt: toIso(d.createdAt),
        paidAt: toIso(d.paidAt),
        printMessage: d.printMessage || ""
      };
    });
    const jobs = jobsSnap.docs.map(doc => {
      const d = doc.data();
      return { orderId: d.orderId || doc.id, fileName: d.fileName || "—", status: d.status || "unknown", message: d.message || "", createdAt: toIso(d.createdAt) };
    });

    res.set("Cache-Control", "no-store");
    res.json({
      stats: {
        total: allCount.data().count,
        paid: paidCount.data().count,
        queued: queuedCount.data().count,
        completed: completedCount.data().count,
        failed: failedCount.data().count,
        revenueRupees: revenuePaise / 100
      },
      orders,
      jobs,
      updatedAt: new Date().toISOString()
    });
  } catch (error) {
    console.error("Admin dashboard data error:", error);
    res.status(500).json({ error: "Dashboard data मिळवता आले नाही. Firestore indexes/permissions तपासा." });
  }
});

app.get("/admin", (req, res) => {
  if (!isAdminAuthenticated(req)) {
    return res.sendFile(path.join(__dirname, "private", "admin.html"));
  }
  res.sendFile(path.join(__dirname, "private", "admin.html"));
});

// ------------------------------------------
// 6. HEALTH CHECK
// ------------------------------------------


// ------------------------------------------
// CUSTOMER ORDER STATUS API
// ------------------------------------------

app.get("/api/order-status/:orderId", async (req, res) => {
  try {
    const orderId = String(req.params.orderId || "").trim();

    if (!/^[a-zA-Z0-9-]{10,100}$/.test(orderId)) {
      return res.status(400).json({ error: "Invalid Order ID" });
    }

    const doc = await db.collection("printOrders").doc(orderId).get();

    if (!doc.exists) {
      return res.status(404).json({ error: "Order not found" });
    }

    const order = doc.data();

    res.json({
      orderId: order.orderId,
      paymentStatus: order.paymentStatus || "pending",
      printStatus: order.printStatus || "pending",
      amountRupees: order.amountRupees || 0,
      updatedAt: order.updatedAt?.toDate?.()?.toISOString() || null
    });

  } catch (error) {
    console.error("Customer order status error:", error.message);
    res.status(500).json({ error: "Could not fetch order status." });
  }
});

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    service: "Tirupati QR Scan & Print"
  });
});

// ------------------------------------------
// 7. WEBSITE ROUTE
// ------------------------------------------

app.get("*", (req, res) => {
  res.sendFile(
    path.join(__dirname, "public", "index.html")
  );
});

// ------------------------------------------
// 8. START SERVER
// ------------------------------------------

const port = Number(process.env.PORT || 3000);

app.listen(port, () => {
  console.log(
    `Tirupati QR Print server running on ${port}`
  );
});



