// Run this on the shop Windows PC. Install SumatraPDF and add its folder to PATH,
// or set SUMATRA_EXE below. Keep this process running for automatic printing.
require("dotenv").config();
const fs = require("fs");
const os = require("os");
const path = require("path");
const https = require("https");
const http = require("http");
const { execFile } = require("child_process");

const BASE_URL = process.env.BASE_URL;
const TOKEN = process.env.PRINT_AGENT_TOKEN;
const SUMATRA_EXE = process.env.SUMATRA_EXE || "SumatraPDF.exe";
const PRINTER_NAME = process.env.PRINTER_NAME || ""; // e.g. Brother DCP-L2541DW
const TEMP_DIR = path.join(os.tmpdir(), "tirupati-qr-print");

if (!BASE_URL || !TOKEN) {
  console.error("Set BASE_URL and PRINT_AGENT_TOKEN in .env");
  process.exit(1);
}
fs.mkdirSync(TEMP_DIR, { recursive: true });

function requestJson(url, options = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https:") ? https : http;
    const req = lib.request(url, options, res => {
      let data = "";
      res.on("data", d => data += d);
      res.on("end", () => {
        try { resolve({ status: res.statusCode, data: JSON.parse(data || "{}") }); }
        catch (e) { reject(e); }
      });
    });
    req.on("error", reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}
function download(url, destination) {
  return new Promise((resolve, reject) => {
    const lib = url.startsWith("https:") ? https : http;
    const file = fs.createWriteStream(destination);
    lib.get(url, response => {
      if (response.statusCode !== 200) return reject(new Error(`Download failed: ${response.statusCode}`));
      response.pipe(file);
      file.on("finish", () => file.close(resolve));
    }).on("error", reject);
  });
}
function printFile(filePath, settings) {
  return new Promise((resolve, reject) => {
    const opts = [];
    if (PRINTER_NAME) opts.push("-print-to", PRINTER_NAME);
    else opts.push("-print-to-default");
    const paper = settings.paper === "Legal" ? "legal" : settings.paper.toLowerCase();
    const printSettings = [
      `paper=${paper}`,
      settings.color === "bw" ? "monochrome" : "color",
           settings.orientation === "landscape" ? "landscape" : "portrait",
      `copies=${Math.max(1, Number(settings.copies) || 1)}`,
      ...(settings.sides === "duplexlong" ? ["duplexlong"] : []),
      "fit"
    ].join(",");
    opts.push("-print-settings", printSettings, "-silent", filePath);
    execFile(SUMATRA_EXE, opts, { windowsHide: true }, (err) => {
      if (err) reject(err); else resolve();
    });
  });
}
async function loop() {
  try {
    const result = await requestJson(`${BASE_URL}/api/agent/next-job`, {
      headers: { "x-agent-token": TOKEN }
    });
    const job = result.data.job;
    if (!job) return;
    const ext = path.extname(job.fileName || ".pdf") || ".pdf";
    const localFile = path.join(TEMP_DIR, `${job.orderId}${ext}`);
    try {
      await download(job.downloadUrl, localFile);
      // SumatraPDF prints PDFs and common image formats. For Word files, convert to PDF first.
      if ([".doc", ".docx"].includes(ext.toLowerCase())) {
        throw new Error("Word files need conversion to PDF before printing. Ask customer to upload PDF.");
      }
      await printFile(localFile, job.settings || {});
      await requestJson(`${BASE_URL}/api/agent/job-result`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-agent-token": TOKEN },
        body: JSON.stringify({ orderId: job.orderId, success: true, message: "Sent to printer" })
      });
      console.log("Printed order:", job.orderId);
    } catch (e) {
      await requestJson(`${BASE_URL}/api/agent/job-result`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-agent-token": TOKEN },
        body: JSON.stringify({ orderId: job.orderId, success: false, message: e.message })
      });
      console.error("Print failed:", job.orderId, e.message);
    } finally {
            setTimeout(() => { try { fs.unlinkSync(localFile); } catch (_) {} }, 60000);
    }
  } catch (e) {
    console.error("Agent error:", e.message);
  }
}
console.log("Tirupati Print Agent started. Printer:", PRINTER_NAME || "Windows default");
setInterval(loop, 5000);
loop();

