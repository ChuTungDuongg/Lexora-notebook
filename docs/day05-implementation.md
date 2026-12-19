# Lexora — Day 05 Implementation & Sprint 1 Finale Summary (22/12/2026)

## 1. Mission & Scope
Day 05 completes **Sprint 1 (P0)** by replacing all sample token quota numbers (`used_tokens = 24_000`, `DevSampleTokenAllowanceAdapter`) with a **Real SQLite-Backed Token Ledger**, **Atomic Hold / Dispatch / Settle / Release Transactions**, **Free-Plan First-Translation Subsidy Policy**, **Deterministic Mock AI Gateway**, **Disconnect / UNKNOWN / Late Reconciliation Handling**, and **Two-Window Synchronized Frontend UI** — without calling any paid external AI provider or incurring API cost.

> **Scope Note**: `Lexora-Dev-Sprints.pdf` and `Lexora-VSF-Engineering-Report.pdf` are not committed in the repository (only `sample.pdf` is present); implementation and acceptance strictly follow the authoritative Day 05 specification and C1/C3/C7/C9/C11/C19 verification matrix provided for Sprint 1 sign-off.

## 2. Architecture & Transaction Boundaries
All quota mutations run inside short serialized SQLite `BEGIN IMMEDIATE` transactions (`PRAGMA journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=15000`). **No SQL transaction is ever held while waiting for the mock provider.**

```mermaid
sequenceDiagram
  participant UI as Next.js Reader / Library
  participant API as FastAPI AI Router
  participant GW as AiGatewayService
  participant Repo as TokenLedgerRepository (SQLite WAL)
  participant Mock as MockAiProvider (Deterministic)

  UI->>API: POST /api/ai/operations (CSRF + Idempotency-Key)
  API->>GW: create_and_dispatch()
  GW->>GW: LibraryPolicy.authorize(document_version)
  GW->>Repo: BEGIN IMMEDIATE -> reserve_operation()
  Note over Repo: Check idempotency/409, plan/model, slots,<br/>Free subsidy serialization & cap, CHECK(settled+held<=granted)
  Repo-->>GW: COMMIT (status=HELD, hold ledger entries)
  GW->>Repo: BEGIN IMMEDIATE -> mark_dispatched() (single winner)
  Repo-->>GW: COMMIT (status=DISPATCHED, attempt_id)
  GW->>Mock: dispatch() [OUTSIDE SQL TRANSACTION]
  alt Completed cleanly
    Mock-->>GW: final verified tokens
    GW->>Repo: BEGIN IMMEDIATE -> record_usage_event_and_settle()
    Repo-->>GW: COMMIT (status=SETTLED, plan+subsidy+release entries)
  else Disconnect / Timeout after DISPATCHED
    Mock-->>GW: unknown_disconnect
    GW->>Repo: BEGIN IMMEDIATE -> mark_unknown() (keeps held tokens!)
    Repo-->>GW: COMMIT (status=UNKNOWN)
  else Provider pre-execution error (0 usage)
    Mock-->>GW: failed_no_usage
    GW->>Repo: BEGIN IMMEDIATE -> release_operation()
    Repo-->>GW: COMMIT (status=RELEASED, 100% hold returned)
  end
  GW-->>UI: Authoritative operation state + synced ledger
```

### P0 SQLite Concurrency Rationale & PostgreSQL Target Migration
- **P0 Fit**: `db.begin_immediate()` serializes read-check-write balance admissions across API threads and background worker processes on a single host with zero external brokers (no Redis/Kafka/billing services).
- **Limits vs PostgreSQL Target**: Single-writer SQLite serializes concurrent token reservations globally across users; migrating to PostgreSQL in post-P0 replaces `BEGIN IMMEDIATE` with per-account row locks (`SELECT ... FROM token_buckets WHERE user_id=$1 AND billing_period=$2 FOR UPDATE`) behind `TokenLedgerRepository`.

## 3. Plan Policy & Token Ledger Invariants (`lexora_web/ai/`)
| Plan | Monthly Total (`total`) | Lexora AI Pro (`pro`) | Lexora AI Ultra (`ultra`) | Free PDF Limit |
| --- | ---: | ---: | ---: | ---: |
| `free` | 200,000 | 0 | 0 | 3 / month |
| `plus` | 800,000 | 0 | 0 | Unlimited (P0) |
| `pro` | 2,000,000 | 100,000 | 0 | Unlimited (P0) |
| `ultra` | 10,000,000 | 400,000 | 100,000 | Unlimited (P0) |

- **Sub-buckets inside Total**: Pro/Ultra calls reserve, settle, and release BOTH `total` and `pro`/`ultra` inside the same transaction without double-counting into `total`.
- **VinAI Offline**: Rejected from online AI Gateway (`400 OFFLINE_MODEL_LOCAL_ONLY`); runs strictly offline in Desktop.
- **Hard Invariants** (enforced by SQL `CHECK` + `UNIQUE` constraints + `verify_ledger_invariants`):
  - `available = granted_tokens - settled_tokens - held_tokens >= 0`
  - `settled_tokens + held_tokens <= granted_tokens` (zero debt, zero negative balance)
  - `actual_used = plan_charged_tokens + subsidized_tokens`
  - `SUM(token_ledger_entries)` exactly equals `token_buckets` counters after restarts.
- **Free First-Translation Subsidy**:
  - Strictly scoped to `plan_code == 'free'`, `operation_type == 'translate'`, `model_id == 'lexora_ai'`, owned document with `available > 0` at admission, and `UNIQUE(owner_id, document_id)` in `free_translation_subsidies` (changing `Idempotency-Key` or uploading replacement `v2` cannot open a second subsidy right).
  - Serialized per `(owner_id, billing_period)` so two concurrent devices cannot open two subsidy rights on the final balance.
  - **C19 Simulated Cap (P1 Demo Scope)**: Configurable `subsidy_budget_caps` protects already-admitted active subsidy operations while blocking new subsidy-needing requests (and combined `auto_translate=true` uploads BEFORE charging `upload_usage`). Real currency budgets, billing, alerts, and financial dashboards remain deferred to P1.

## 4. Module Ownership & Day 04 Integration Points
| File | Responsibility |
| --- | --- |
| `lexora_web/ai/schema.py` | Additive idempotent migration (`user_plan_states`, `token_buckets`, `ai_operations`, `ai_attempts`, `ai_usage_events`, `token_ledger_entries`, `free_translation_subsidies`, `subsidy_budget_caps`). |
| `lexora_web/ai/policy.py` | Plan & model specs, VinAI offline guard, Vietnamese number & exact C11 summary formatter. |
| `lexora_web/ai/schemas.py` | Strict `extra='forbid'` request validation (blocks client-spoofed `used_tokens`, `subsidized_tokens`, `plan_code`, `actual_tokens`). |
| `lexora_web/ai/repository.py` | `TokenLedgerRepository`: atomic reserve/dispatch/unknown/settle/release/cancel, cumulative usage dedup, period rollover settlement into original period, plan upgrade without clawback, invariant verification. |
| `lexora_web/ai/adapter.py` | `TokenLedgerAllowanceAdapter`: replaces `DevSampleTokenAllowanceAdapter` inside `IngestionService`, reads live `token_buckets` on the caller's existing `conn` transaction (no nested SQLite locks), fails closed. |
| `lexora_web/ai/provider.py` | `MockAiProvider`: deterministic offline scenarios + per-operation/attempt call counters. |
| `lexora_web/ai/service.py` | `AiGatewayService`: authorization via `LibraryPolicy`, out-of-transaction dispatch, disconnect->`UNKNOWN`, late reconciliation, cancellation. |
| `lexora_web/ai/router.py` | `GET /api/user/quota`, `GET /api/user/usage`, `GET /api/ai/operations`, `POST /api/ai/operations`, `GET /api/ai/operations/{id}`, `POST /api/ai/operations/{id}/cancel`. |
| `lexora_web/workspaces_router.py` | Removed hardcoded `used_tokens = 24_000`; reads live `TokenLedgerRepository` (`is_sample_data = False`). |
| `lexora_web/ingestion/service.py` & `router.py` | Keeps default upload read-only (`auto_translate=false`); optional `auto_translate=true` serializes Free subsidy & C19 cap check BEFORE charging `upload_usage`. |
| `apps/web/src/...` | Live Token Ledger UI in Library, Upload Dialog, Account & Quota (usage history table), and Reader AI Gateway panel (simulated Translate & Q&A, stable `Idempotency-Key` retry, two-window focus sync, logout wipe, top-center Toast fix). |

## 5. Sprint 1 Exit Evidence (C1, C3, C7, C9, C11, C19 + A/B Isolation)
Verified directly via live SQLite transactions, `threading.Barrier` concurrency, and real standalone worker subprocess stop/restart (`scratch/day05_sprint1_evidence.json`):

| Case | Operation / Job ID | Mock Calls | User Plan Charged | Lexora Subsidized | Final Balance | PDF Uploads | Reconciled |
| --- | --- | ---: | ---: | ---: | ---: | ---: | --- |
| **C1** (Worker stop p.1 → restart p.1–3, 0 dupes) | `op_c69c5ec17cdf4608a8d66a3792bff556` / `job_833098e03b9b4e84a5ba2002806e94b4` | 0 | 0 | 0 | 200,000 | 1 | **PASS** |
| **C3** (100 granted, 10×30 Barrier: 5 web + 5 desktop_sim) | `af7707a9...`, `76ea560d...`, `28d9b0fa...` (3 ok / 7 denied) | 0 | 0 (held 90) | 0 | 10 | 0 | **PASS** |
| **C7** (100 granted, hold 30 → UNKNOWN → dup 18) | `2290c1b6a05046b7a84a1308d59325be` | 1 | 18 (rel 12) | 0 | 82 | 0 | **PASS** |
| **C9** (200k granted, hold 135k → actual 120k) | `cf8beb86f76442ba9129b11cce71e189` | 1 | 120,000 (rel 15k) | 0 | 80,000 | 0 | **PASS** |
| **C11** (Free 200k, 2 PDFs × 120k + replay) | `c00de4e7...` & `cfc52c5a...` | 2 | 200,000 | 40,000 | 0 | 2 | **PASS** |
| **C19 (P1 Simulated Cap)** (80k race + cap 40k + blocked upload+translate) | `2da23a51b48947949d6e5e75ba739a1a` (1 ok / 1 denied) | 1 | 80,000 | 40,000 | 0 | 2 (`+0` blocked) | **PASS** |
| **A/B Isolation** (User B on A's doc/job/content/AI op/cancel) | A op `65b449b663914b999bb56b494e3ae942` → B got 404 (×5), 5 audit denials | 1 (A only) | — | — | Isolated | Isolated | **PASS** |

Exact verified C11 Vietnamese summary string:
> `Đã dùng 200.000/200.000 token. Lexora đã hỗ trợ 40.000 token. Còn 0 token trong kỳ này.`

## 6. Local Run & Mentor Demo Script (3 Minutes)
```powershell
# Terminal 1 — FastAPI backend (port 8000)
.\.runtime\Scripts\python.exe -m uvicorn lexora_web.app:app --host 127.0.0.1 --port 8000

# Terminal 2 — Standalone Persistent Worker
.\.runtime\Scripts\python.exe -m lexora_web.ingestion.worker --poll-interval 0.5

# Terminal 3 — Next.js frontend (port 3000)
Set-Location apps\web
npm.cmd run start -- -H 127.0.0.1 -p 3000
```
1. Open `http://127.0.0.1:3000/login` in **two windows** with `minh.nguyen@lexora.local` (Free, 200,000 tokens).
2. In Window 1: open *Light and Color* → click **AI Gateway** tab → click **Dịch thử PDF (Mô phỏng)** and ask a simulated Q&A question.
3. Focus Window 2 → open **Tài khoản & Hạn mức** → observe synchronized live balance (`Đã chốt`, `Khả dụng`, separate `Lượt PDF`), and expandable operation history (0 duplicate POSTs on reload).
4. Log into `lan.vo@lexora.local` in an incognito window → verify zero access (`404`) to Account A's documents, jobs, or AI operations.
