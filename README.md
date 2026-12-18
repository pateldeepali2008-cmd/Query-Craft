# Query-Craft — QURA AI Backend (AWS Winter Hacks 2026)

**QURA AI** is the domain-specific, narrow-AI analytics backend for the **Query-Craft** platform. It lets showroom managers ask natural-language questions via **voice or text**, safely translates them into read-only MySQL queries using **Amazon Bedrock**, validates them against destructive operations, executes them against **AWS RDS (`showroom`)**, and returns a strictly grounded summary alongside a chart recommendation.

---

## 1. System Architecture & Pipeline

Every natural-language request flows through a modular, read-only pipeline:

```text
User Question (Voice / Text)
   │
   ├── [Optional] voice_stt.py      → Transcribes audio to plain text (Gemini / OpenAI)
   ▼
ai_analyst.py (QURA AI)
   ├── 1. Bedrock Converse API      → Generates a single MySQL 8.0 SELECT query
   ├── 2. sql_guardrail.py          → Enforces read-only SQL & blocks unsafe keywords/schemas
   ├── 3. db_connector.py           → Executes sanitized query on AWS RDS (showroom)
   ├── 4. Deterministic Chart Logic → Picks "bar" | "line" | "pie" | "none"
   └── 5. Bedrock Summary Engine    → Summarizes strictly from returned DB rows
   ▼
Standardized JSON Output → FastAPI (app.py) → React Frontend Dashboard
```

---

## 2. Repository Structure (Backend Branch)

```text
Query-Craft/
├── ai_analyst.py       # QURA AI orchestrator (Bedrock SQL, chart logic, summary, CLI)
├── db_connector.py     # AWS RDS / MySQL connectivity via PyMySQL + Pandas
├── sql_guardrail.py    # Strict read-only SQL tokenizer, validator, and sanitizer
├── voice_stt.py        # Speech-to-Text module (Gemini 2.5 Flash / OpenAI Whisper)
├── .env.example        # Template for required environment variables (no real secrets)
└── README.md           # Backend documentation & team integration handoff
```

---

## 3. Core Modules

### `ai_analyst.py` (Main Entry Point)
- **Entry Function:** `analyze_query(question: str, schema_context: str | None = None) -> dict`
- Uses Amazon Bedrock (`boto3` `bedrock-runtime` `converse` API) to generate SQL and summaries.
- Handles JSON-safe normalization for `Decimal`, `date`/`datetime`, and `NaN`/`Inf` values.
- Includes deterministic `recommend_chart()` logic:
  - Empty result, 1 row, or no numeric metric → `"none"`
  - Temporal/date columns with metrics → `"line"`
  - Small categorical share/breakdown (2–6 rows) → `"pie"`
  - Category vs. numeric comparison → `"bar"`

### `sql_guardrail.py` (Security Layer)
- Tokenizes SQL and strictly permits only single `SELECT` or `WITH ... SELECT` queries.
- Blocks mutating statements (`INSERT`, `UPDATE`, `DELETE`, `DROP`, `ALTER`, `TRUNCATE`, `CREATE`, `REPLACE`), file operations (`INTO OUTFILE`, `LOAD_FILE`), DoS functions (`SLEEP`, `BENCHMARK`), session variables (`@`), executable comments (`/*! ... */`), and system schemas (`mysql`, `information_schema`, `performance_schema`, `sys`).
- Exposes `check_sql()`, `validate_sql()`, `clean_sql_output()`, and `is_safe_sql()`.

### `db_connector.py` (Database Layer)
- Loads DB config from `.env` (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`).
- `run_safe_query(sql: str) -> pd.DataFrame` validates every query through `sql_guardrail.check_sql()` *before* opening a database connection.

### `voice_stt.py` (Speech-to-Text)
- `transcribe_audio(audio_source, mime_type="audio/wav") -> str` supports local file paths or raw audio bytes.
- Auto-selects **Gemini** (`GEMINI_API_KEY`) or **OpenAI Whisper** (`OPENAI_API_KEY`), or respects explicit `STT_PROVIDER`.

---

## 4. Standardized Output Contract

All calls to `ai_analyst.analyze_query(question)` return this exact JSON structure so the FastAPI layer and Frontend UI stay decoupled:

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

- `recommended_chart` is always one of: `"bar"`, `"line"`, `"pie"`, or `"none"`.
- `data` is a JSON-serializable `list[dict]`.
- `sql` is the sanitized, read-only query that was executed.

---

## 5. Database Schema (`showroom` — MySQL 8.0)

| Table | Key Columns | Notes |
|---|---|---|
| `cars` | `Car_Id`, `Car_Name`, `Company`, `Car_Type`, `Fuel_Type`, `` `Price($)` ``, `Engine_Type`, `` `Power(HP)` `` | Always wrap `` `Price($)` `` and `` `Power(HP)` `` in backticks |
| `customers` | `Customer_Id`, `Customer_name`, `Phone_Number`, `Email`, `Address`, `City` | Note lowercase `n` in `Customer_name` |
| `employees` | `Employee_Id`, `Employee_Name`, `Role`, `Phone_Number`, `Salary`, `Experience` | Linked via `orders.Employee_Id` |
| `orders` | `Order_Id`, `Customer_Id`, `Car_Id`, `Employee_Id`, `Order_Date`, `Quantity` | Joins cars, customers, employees |
| `payments` | `Payment_Id`, `Order_Id`, `Amount`, `Payment_Mode`, `Status` | `Status`: `Paid`, `EMI`, `Pending` |

---

## 6. Local Setup & Environment Variables

1. **Create your local `.env` from the template** (never commit `.env`):
   ```powershell
   Copy-Item .env.example .env
   ```
2. **Fill in the required variables:**
   - **AWS Bedrock:** `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` (default `ap-southeast-2`), `BEDROCK_MODEL_ID` (use an active **Inference Profile ID or ARN** if on-demand invocation isn't supported for the model).
   - **AWS RDS / MySQL:** `DB_HOST`, `DB_PORT` (`3306`), `DB_USER`, `DB_PASSWORD`, `DB_NAME` (`showroom`).
   - **Speech-to-Text:** `STT_PROVIDER` (optional), `GEMINI_API_KEY` and/or `OPENAI_API_KEY`.
3. **Install dependencies inside `.venv`:**
   ```powershell
   .\.venv\Scripts\pip install boto3 botocore pandas pymysql python-dotenv
   ```
   *(Optional for STT SDKs: `google-genai` / `openai` — REST fallbacks are already built into `voice_stt.py`.)*

---

## 7. Running & Verification

Run all checks from the project root using `.venv`:

```powershell
# 1. Verify SQL guardrail (10/10 read-only & injection checks)
.\.venv\Scripts\python.exe -B sql_guardrail.py

# 2. Verify Voice STT config & input validation (offline)
.\.venv\Scripts\python.exe -B voice_stt.py

# 3. Verify DB guardrail rejection & live RDS connectivity
.\.venv\Scripts\python.exe -B db_connector.py

# 4. Verify QURA AI offline self-checks (schema, prompts, JSON, charts)
.\.venv\Scripts\python.exe -B ai_analyst.py

# 5. Run live end-to-end query (Bedrock + Guardrail + RDS)
.\.venv\Scripts\python.exe -B ai_analyst.py --live --question "Show top 5 most expensive cars"
```

---

## 8. Team Integration Notes

### For FastAPI Integration (Amit — `app.py`)
- Import and call `analyze_query(question)` from `ai_analyst.py`.
- Catch `AIAnalystError` (from `ai_analyst`) and `ValueError` (from `db_connector` / `sql_guardrail`) and return clean HTTP `400` / `500` JSON responses.
- Enable **CORS** for the frontend dev server so `http://localhost:8000/api/query` works cleanly.
- Keep `.env` local on your machine—do not push real credentials to GitHub.

### For Frontend Integration (Hariom — React UI & Auth)
- Default the active visualization tab (`Bar` | `Line` | `Pie` | `None`) to `response.recommended_chart`, allowing the manager to switch manually.
- Render `response.summary` above the chart/table view, and use `response.data` for both charts and CSV exports.
- Use `response.engine` (`"QURA AI"`) for engine branding if needed.

---

## 9. Security Reminders

- **Never commit `.env`** — always verify with `git status` before pushing.
- **Read-only by default** — every query passes through `sql_guardrail.py` before touching RDS.
- **Credential Hygiene** — rotate/revoke any AWS IAM keys used during hackathon live testing once demos wrap up.