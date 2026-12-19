# Query-Craft — QURA AI Frontend (AWS Winter Hacks 2026)

**QURA AI Frontend** is the React + Vite + TypeScript web interface for the **Query-Craft** showroom analytics platform. It provides Firebase Authentication, Firestore-persisted chat sessions, voice/text query input, `/api` routing to the FastAPI backend, SQL inspection, interactive charts, and CSV/PDF report exports.

---

## 1. System Architecture & Request Flow

User (Voice / Text)
-> Firebase Auth & Firestore (Sign-in & chat history)
-> Vite Dev Server (:8443) proxies /api/* to FastAPI (127.0.0.1:8000)
-> FastAPI Backend -> ai_analyst.py -> sql_guardrail.py -> AWS RDS (showroom)
-> UI Workspace (Summary + Bar / Line / Pie / Table / SQL + CSV / PDF Export)

---

## 2. Repository Structure (Frontend Branch)

Query-Craft-Frontend/
|-- src/                  # Auth modal, chat workspace, chart views, exporters, API client
|-- public/               # Static assets
|-- index.html            # Root HTML entry
|-- vite.config.ts        # Dev server (port 8443) & /api proxy configuration
|-- package.json          # Dependencies & pnpm scripts
`-- README.md             # Frontend documentation & deployment handoff

---

## 3. Core Capabilities

- **Authentication & Demo Fallback:** Email/Password and Google sign-in via Firebase Auth, Firestore history persistence, and a **Demo Analyst** session option for local walkthroughs.
- **Query & Voice Workspace:** Sends natural-language showroom prompts over `/api` and supports browser microphone capture on secure contexts (`localhost` or HTTPS).
- **Multi-View Analytics:** Renders responses across **Bar**, **Line**, **Pie**, **Table**, and **SQL** tabs, defaulting to `recommended_chart` when available.
- **Report Exports:** Download result sets as **CSV** and export **PDF** reports (with optional SQL inclusion).

---

## 4. API & Data Contract

{
"engine": "QURA AI",
"summary": "The most expensive car in the showroom is the Ciron by Bugatti priced at $3,500,000...",
"recommended_chart": "bar",
"data": [
{
  "Car_Name": "Ciron",
  "Company": "Bugatti",
  "Price($)": 3500000
}
],
"sql": "SELECT Car_Name, Company, `Price($)` FROM cars ORDER BY `Price($)` DESC LIMIT 5"
}

---

## 5. Local Setup & Environment Variables

1. Install dependencies: `pnpm install`
2. Create local `.env` / `.env.local` (never commit secrets):
- `VITE_API_BASE_URL=http://127.0.0.1:8000`
- `VITE_FIREBASE_API_KEY=...`
- `VITE_FIREBASE_AUTH_DOMAIN=qura-ai-cb65e.firebaseapp.com`
- `VITE_FIREBASE_PROJECT_ID=qura-ai-cb65e`
- `VITE_FIREBASE_STORAGE_BUCKET=qura-ai-cb65e.firebasestorage.app`
- `VITE_FIREBASE_MESSAGING_SENDER_ID=...`
- `VITE_FIREBASE_APP_ID=...`
3. Start dev server: `pnpm run dev` (with FastAPI running on `127.0.0.1:8000`).

---

## 6. Build & Verification

- `pnpm run build`
- `pnpm run preview`

---

## 7. Deployment & Integration Handoff (AWS EC2 / main)

- Merge `Frontend-ui/ux` and `backend-ai` into `main` before building on EC2.
- Serve `dist/` over HTTPS and reverse-proxy `/api` to FastAPI (`127.0.0.1:8000`).
- Add the final production domain (without protocol or port) to **Firebase Console -> Authentication -> Settings -> Authorized domains**.
- Restrict FastAPI CORS `allow_origins` to the deployed frontend origin.

---

## 8. Known Constraints & Demo Notes

- **LAN IP Auth Limitation:** Raw LAN IPs (like `192.168.1.6`) are rejected by Firebase Authorized Domains; use **Demo Analyst** locally.
- **Microphone Secure Context:** Browsers block `getUserMedia` prompts on non-HTTPS LAN URLs; test voice on `localhost` or HTTPS.
- **SQL Guardrail Behavior:** Blocked keywords (like `SHOW`) are rejected; prefer `SELECT`-style prompts like `Top 5 cars` or `Record of petrol cars`.
