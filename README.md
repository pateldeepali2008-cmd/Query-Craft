# Query-Craft — QURA AI Platform (AWS Winter Hacks 2026)

**QURA AI** is the read-only conversational analytics platform for automotive showrooms under **Query-Craft**, built for **AWS Winter Hacks 2026**. Showroom managers can query live inventory, orders, and revenue via **voice or text**, inspect generated SQL, switch visualizations, export **CSV / PDF** reports, and sync chat history across devices.

- **Live Deployment:** `https://quraai.duckdns.org`
- **Repository:** `https://github.com/pateldeepali2008-cmd/Query-Craft`
- **Branches:** `main` (full-stack platform & integration), `backend-ai` (FastAPI / Bedrock / RDS), `Frontend-ui/ux` (React / Vite / Firebase UI)

---

## 1. System Architecture & Pipeline

```text
User Question (Voice / Text)
   │
   ├── [Optional] voice_stt.py      -> Transcribes audio to plain text (Gemini / OpenAI)
   ▼
React / Vite / TypeScript UI (AWS EC2 + Nginx + DuckDNS)
   ├── Firebase Auth & Cloud Firestore (asia-south1) -> Cross-device session & chat sync
   └── /api proxy -> FastAPI Backend
                        │
                        ├── 1. Bedrock Converse API      -> Generates single MySQL 8.0 SELECT query
                        ├── 2. sql_guardrail.py          -> Enforces read-only SQL & blocks mutations
                        ├── 3. db_connector.py           -> Executes sanitized query on AWS RDS (showroom)
                        ├── 4. Deterministic Chart Logic -> Recommends "bar" | "line" | "pie" | "none"
                        └── 5. Bedrock Summary Engine    -> Summarizes strictly from returned DB rows
```

---

## 2. Repository Structure

```text
Query-Craft/
├── ai_analyst.py       # QURA AI orchestrator (Bedrock SQL, chart logic, summary, CLI)
├── db_connector.py     # AWS RDS / MySQL connectivity via PyMySQL + Pandas
├── sql_guardrail.py    # Strict read-only SQL tokenizer, validator, and sanitizer
├── voice_stt.py        # Speech-to-Text module (Gemini 2.5 Flash / OpenAI Whisper)
├── src/                # React + Vite + TypeScript frontend (charts, CSV/PDF export, auth)
├── public/             # Static assets & brand icons
├── .env.example        # Template for required environment variables (no real secrets)
└── README.md           # Platform documentation & team integration handoff
```

---

## 3. Core Modules & Security Guardrails

### `ai_analyst.py` (Main Entry Point)
- **Entry Function:** `analyze_query(question: str, schema_context: str | None = None) -> dict`
- Uses Amazon Bedrock (`boto3` `bedrock-runtime` `converse` API) for SQL generation and grounded summaries.
- Normalizes `Decimal`, `date`/`datetime`, and `NaN`/`Inf` into JSON-safe values.
- Includes deterministic `recommend_chart()` logic (`"bar"`, `"line"`, `"pie"`, `"none"`).

### `sql_guardrail.py` (Security Layer)
- Tokenizes SQL and strictly permits only single `SELECT` or `WITH ... SELECT` queries.
- Blocks mutating statements (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, `CREATE`, `REPLACE`), file operations (`INTO OUTFILE`, `LOAD_FILE`), DoS functions (`SLEEP`, `BENCHMARK`), session variables (`@`), executable comments (`/*! ... */`), and system schemas (`mysql`, `information_schema`, `performance_schema`, `sys`).
- Exposes `check_sql()`, `validate_sql()`, `clean_sql_output()`, and `is_safe_sql()`.

### `db_connector.py` (Database Layer)
- Loads DB config from `.env` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).
- `run_safe_query(sql: str) -> pd.DataFrame` runs `sql_guardrail.check_sql()` before opening any database connection.

### `voice_stt.py` (Speech-to-Text)
- `transcribe_audio(audio_source, mime_type="audio/wav") -> str` supports local file paths or raw audio bytes via Gemini or OpenAI Whisper.

---

## 4. Standardized Output Contract

```json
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
```

---

## 5. Database Schema (`showroom` — MySQL 8.0)

| Table | Key Columns | Notes |
|---|---|---|
| `cars` | `Car_Id`, `Car_Name`, `Company`, `Car_Type`, `Fuel_Type`, `` `Price($)` ``, `Engine_Type`, `` `Power(HP)` `` | Always wrap `` `Price($)` `` and `` `Power(HP)` `` in backticks |
| `customers` | `Customer_Id`, `Customer_name`, `Phone_Number`, `Email`, `Address`, `City` | Lowercase `n` in `Customer_name` |
| `employees` | `Employee_Id`, `Employee_Name`, `Role`, `Phone_Number`, `Salary`, `Experience` | Linked via `orders.Employee_Id` |
| `orders` | `Order_Id`, `Customer_Id`, `Car_Id`, `Employee_Id`, `Order_Date`, `Quantity` | Joins cars, customers, employees |
| `payments` | `Payment_Id`, `Order_Id`, `Amount`, `Payment_Mode`, `Status` | `Status`: `Paid`, `EMI`, `Pending` |

---

## 6. Local Setup & Verification

### Backend (Python / FastAPI)
```powershell
Copy-Item .env.example .env
.\.venv\Scripts\pip install -r requirements.txt
.\.venv\Scripts\python.exe -B sql_guardrail.py
.\.venv\Scripts\python.exe -B voice_stt.py
.\.venv\Scripts\python.exe -B db_connector.py
.\.venv\Scripts\python.exe -B ai_analyst.py
.\.venv\Scripts\python.exe -B ai_analyst.py --live --question "Show top 5 most expensive cars"
```

### Frontend (React + Vite + TypeScript)
```powershell
pnpm install
pnpm run build
```

> Note: Vite embeds `VITE_FIREBASE_*` variables at build time. Rebuild (`pnpm run build`) and reload Nginx whenever `.env` values change.

---

## 7. Screenshots

| Home & Quick Prompts | Live Analytics & Exports |
| :---: | :---: |
| ![QURA AI Home](docs/screenshots/landing_ui.png) | ![Top 5 Cars Chart](docs/screenshots/top_5_cars_chart.png) |

| Read-Only SQL Guardrail | Firebase Authentication |
| :---: | :---: |
| ![SQL Guardrail Block](docs/screenshots/sql_guardrail_block.png) | ![Firebase Auth Profile](docs/screenshots/firebase_auth_profile.png) |

## 8. Team Integration & Security Notes

- **Backend / API:** Return clean HTTP `400`/`500` responses for `AIAnalystError` and `ValueError`; keep CORS configured for the frontend origin.
- **Frontend / Auth:** Default active chart tab to `response.recommended_chart`, support CSV/PDF export, and sync threads via Firebase Auth + Cloud Firestore.
- **Security:** Never commit `.env` or credentials; scope Firestore Security Rules to authenticated owners (`request.auth.uid`) in production and rotate temporary hackathon keys after demos.
- **Contributors:** Aakash Samai, Deepali Patel, Amit (FastAPI), Hariom (React UI & Auth).