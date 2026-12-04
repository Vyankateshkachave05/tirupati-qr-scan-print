# Tirupati QR Scan & Print – Admin Dashboard Update

## Admin Dashboard
- Open `http://localhost:3000/admin`
- Sign in using `ADMIN_PASSWORD` from your local `.env` file.
- Dashboard reads live order and print-job data from Firestore collections `printOrders` and `printJobs`.
- Admin session is stored in a signed HttpOnly, SameSite=Strict cookie and expires after 12 hours.
- Dashboard is read-only: it does not manually mark payments paid or trigger duplicate prints.

## Required local setup
1. Copy `.env.example` to `.env` and fill in your own current credentials locally. Never upload `.env`.
2. Set `ADMIN_PASSWORD` to a long unique password.
3. Set `ADMIN_SESSION_SECRET` to a random secret of at least 32 characters. Example PowerShell command: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`
4. Keep your Firebase service account JSON on your PC and set `GOOGLE_APPLICATION_CREDENTIALS` to its local path. Never share this JSON.
5. Run `npm install`, then `npm start`.
6. Open `http://localhost:3000/admin`.

## Important security
The original uploaded archive contained `.env`, `serviceAccountKey.json` and `rzp-key.csv`. Treat all credentials from that archive as exposed. Rotate the Razorpay API secret, Cloudinary API secret and Firebase service-account key; replace the print-agent token too. If a webhook secret was ever included or reused, rotate it in Razorpay and update `.env`. Do not reuse the old credentials.

## Current limitations
- This dashboard depends on Firestore access and the existing `printOrders` / `printJobs` data. It does not create missing records.
- Revenue uses Firestore aggregation. If the installed Firestore SDK cannot aggregate, the fallback totals up to 500 paid orders; verify this for a large production dataset.
- Dashboard shows the latest 100 orders and latest 12 print jobs.
- This update does not implement PDF merge/split/compress or DOC/DOCX printing.
- Test login, Firestore reads, webhook, and actual print workflow locally before production.
