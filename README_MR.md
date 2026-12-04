# Tirupati QR Scan & Print – सेटअप मार्गदर्शक

## या प्रोजेक्टमध्ये काय आहे?
- ग्राहकांसाठी मराठी + इंग्रजी वेबसाइट
- PDF / JPG / PNG / Word अपलोड (20 MB मर्यादा)
- Razorpay Checkout
- Razorpay Webhook द्वारे server-side payment confirmation
- Firebase Storage मध्ये private document upload
- Firestore मध्ये orders आणि print jobs
- Windows PC वरील Print Agent + SumatraPDF द्वारे automatic print dispatch
- Image OCR (Tesseract.js; उपलब्ध भाषा eng+mar)

## अत्यंत महत्त्वाचे
हा starter project आहे. प्रत्यक्ष दुकानात वापरण्यापूर्वी test mode मध्ये तपासा.
PDF Merge/Split/Compress बटणे सध्या मार्गदर्शक संदेश दाखवतात; पूर्ण PDF editor अजून जोडलेला नाही.
Advanced AI photo enhancement / document understanding साठी स्वतंत्र AI API आणि खर्चाचे नियंत्रण आवश्यक आहे.
Word DOC/DOCX सध्या Print Agent मध्ये थांबवले आहेत; आधी PDF मध्ये रूपांतर करावे.
ग्राहकाने निवडलेली page count अचूक PDF पानसंख्येशी जुळते का, याची server-side पडताळणी पुढे जोडा.

## 1) आवश्यक सॉफ्टवेअर
- Node.js LTS
- Firebase project (Firestore + Storage enabled)
- Razorpay account (सुरुवातीला Test Mode)
- दुकानातील Windows PC
- SumatraPDF
- Printer driver (उदा. Brother DCP-L2541DW)

## 2) Firebase सेटअप
1. Firebase Console मध्ये Firestore Database आणि Storage सुरू करा.
2. Project Settings > Service Accounts मधून service account key तयार करा.
3. JSON फाइल प्रोजेक्टच्या server folder मध्ये `serviceAccountKey.json` नावाने ठेवा.
4. ही फाइल GitHub वर कधीही upload करू नका.
5. Storage bucket नाव `.env` मध्ये भरा.

### Firestore Rules
Backend Firebase Admin SDK वापरतो; Admin SDK Firestore rules bypass करतो. Client कडून थेट orders किंवा printJobs लिहिण्याची परवानगी देऊ नका.

### Storage Rules (client access बंद)
```text
rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    match /{allPaths=**} {
      allow read, write: if false;
    }
  }
}
```

## 3) Razorpay सेटअप
1. Razorpay Dashboard > Account & Settings > API Keys > Test Key तयार करा.
2. Key ID आणि Secret `.env` मध्ये भरा.
3. Razorpay Dashboard > Webhooks मध्ये webhook URL जोडा:
   `https://YOUR-DOMAIN/api/razorpay-webhook`
4. Event म्हणून `order.paid` निवडा.
5. Webhook secret `.env` मधील `RAZORPAY_WEBHOOK_SECRET` मध्ये भरा.
6. Live payment सुरू करण्यापूर्वी Test Mode मधील payment आणि webhook पूर्ण तपासा.

## 4) Server सुरू करा
```bash
npm install
copy .env.example .env
```
`.env` मधील सर्व माहिती भरा. `serviceAccountKey.json` योग्य ठिकाणी ठेवा.

```bash
npm start
```
Local test: `http://localhost:3000`

Production मध्ये HTTPS वापरणे आवश्यक आहे. Razorpay webhook साठी public HTTPS domain आवश्यक आहे.

## 5) Windows Print Agent
1. SumatraPDF install करा.
2. Windows Settings > Printers & scanners मध्ये प्रिंटरचे नाव तपासा.
3. `.env` मध्ये `BASE_URL`, `PRINT_AGENT_TOKEN` आणि `PRINTER_NAME` भरा.
4. Print Agent साठी Node.js install असलेल्या Windows PC वर project folder ठेवा.
5. `npm install` नंतर:
```bash
npm run print-agent
```
Agent सतत चालू ठेवा. Windows Task Scheduler मधून startup वर चालू करण्याची व्यवस्था करा.

उदाहरण `.env`:
```text
BASE_URL=https://YOUR-DOMAIN.example
PRINT_AGENT_TOKEN=a-long-random-secret
PRINTER_NAME=Brother DCP-L2541DW
SUMATRA_EXE=C:\Program Files\SumatraPDF\SumatraPDF.exe
```

## 6) किंमत बदलणे
`server.js` मधील `getPrintAmount()` मध्ये सध्या नमुना दर:
- B/W ₹2 प्रति पान
- Colour ₹5 प्रति पान

तुमच्या दुकानाच्या प्रत्यक्ष दरानुसार बदला. पेमेंट रक्कम server वर मोजली जाते.

## 7) Production आधी आवश्यक सुधारणा
- Admin dashboard आणि सुरक्षित admin login जोडणे
- PDF पानसंख्या server-side मोजणे
- Word-to-PDF conversion जोडणे
- PDF merge/split/compress प्रत्यक्ष implement करणे
- Image files print करण्यापूर्वी PDF मध्ये convert करणे
- एकाच job चे duplicate printing टाळण्यासाठी robust claim/lease प्रणाली
- Failed job साठी admin retry आणि manual approval
- File retention policy व scheduled deletion
- Customer privacy notice आणि consent
- Print queue मध्ये paper size / colour / copies प्रत्यक्ष printer वर verify करणे
- Malware scanning, upload throttling, CAPTCHA आणि abuse protection
- Webhook event replay / duplicate event handling

## 8) QR Code
तुमच्या live website चा HTTPS URL तयार झाल्यावर त्या URL चा QR Code तयार करा. QR मध्ये थेट वेबसाइटचा URL असावा.
