# Day 05 independent QA plan — AI Gateway & Token Ledger

Status: Phase 1 baseline authored before execution. Phase 2 is now authorized;
execution results are recorded separately in `day05-qa-report.md`. No Phase 3
browser journeys have run. These tables preserve the pre-execution baseline.
Branch: `feat/day05-ai-gateway-token-ledger`. Scope: documentation and new tests
only; no production changes, commits, pushes, PRs, or merges.

## Sources and evidence boundaries

Reviewed `day04-implementation.md`, `day04-qa-report.md`,
`lexora_web/ingestion/accounting.py`, `lexora_web/ai/provider.py`, and
`tests/test_day04_e2e.py`. Day 04 numbers are historical evidence, not proof of
Day 05 correctness. The sample token allowance adapter must be replaced at
integration. Provider scenarios and call counters are server/test controlled;
clients must not be able to select token usage or bypass admission.

The global shadcn MCP received a real search invocation for `table` in `@shadcn`
(limit 3). It returned `MCP tool call cancelled: interactive approval is unavailable
in exec mode`; search functionality is blocked, not verified successful.
`C:\Users\ADMIN\.agents\skills\ui-ux-pro-max\SKILL.md` exists.

## Independent requirement traceability matrix

All entries are PLANNED, with acceptance implementation deferred until integration.
`A` means forthcoming `tests/test_day05_acceptance_qa.py`; `E` means the new
`tests/test_day05_e2e.py`; `R` means unchanged regression suites.

| Requirement | Independent acceptance oracle | Planned evidence |
| --- | --- | --- |
| C1 durable ingestion | Kill after committed page 1; resume unique pages, one version/upload, zero AI debit | A C1 + R Day 04 |
| C3 atomic shared wallet | Barrier-start ten distinct keys, 5 Web/5 Desktop; 3 accepted, 7 denied, 90 held/10 available | A C3; E shared quota |
| C7 unknown dispatch | Keep reservation on disconnect; reconcile usage once without redispatch | A C7 |
| C9 reserve vs actual | 135,000 reserve, 120,000 use, 15,000 release | A C9 |
| C11 first translation protection | Two files consume allowance then subsidy, no debt or replay charge | A C11; E exact banner |
| C11 edge and upload limit | Exact/over allowance, read preservation, fourth PDF blocked, old-file Q&A allowed | A C11 variants |
| C19 subsidy race | Two synchronized devices, one subsidy right; loser creates no upload usage | A C19 simulated |
| Model access | Plan, activity, expiry, sub-buckets, offline rejection; denial before dispatch | A permissions |
| Idempotency | Same key simultaneous/replay/rollover stable; changed body 409 | A idempotency; E reload |
| Fault recovery | Pre/post dispatch cancel, unknown, repeated/reordered/cumulative usage, callback race | A faults |
| Owner/session/grant/CSRF | Every listed endpoint isolates owners; expired/revoked/missing-CSRF denied without mutations | A authorization; E isolation/logout |
| Billing continuity | Late settlement targets original period; upgrade preserves subsidy history | A period/upgrade |
| Browser journeys | Same-account contexts; Reader Q&A/Translate; reload; exact VI; themes/mobile | E all journeys |
| Day 04 carry-over | Abrupt kill and published orphan reconciliation; grant revocation exercised independently | A carry-over + R Day 03 isolated grant |
| Sprint 1 reliability exit | No overspend, duplicate dispatch/debit/pages, unauthorized reads/writes, or orphan exposure | A + E + R Day 02/03/04 |
| Sprint 1 delivery honesty | Mock provider clearly labeled; upload tokens real; evidence includes failures and skips | Report + E simulated output |

## Pre-execution expected balance tables

All numbers below are fixed test inputs/oracles BEFORE running any test. Each row
is independent unless its case explicitly sequences rows. Integers are tokens.
`before_hold` is spendable allowance immediately before this operation;
`held` and `available_during_hold` are snapshots at the specified barrier/dispatch
boundary. `actual_used`, `plan_charged`, `lexora_subsidized`, and `released` are
operation deltas except explicitly labeled cumulative/replay rows. `final_available`
is the endpoint snapshot (UNKNOWN rows are unresolved). `pdf_uploads` and
`mock_provider_calls` are cumulative counts in that isolated case. Seeded old PDFs
have zero current-period upload usage. No row implies another period's balances.

Conservation: available = granted - cumulative plan charges - outstanding holds;
actual = plan charged + subsidy; no negative wallet or debt. Release is unused
reserved PLAN tokens, never subsidy. Subsidy rights are separate from tokens.
Unknown actual usage is `unknown`, never fabricated as zero.

### Core acceptance cases

| Case / checkpoint | granted | before_hold | held | available_during_hold | actual_used | plan_charged | lexora_subsidized | released | final_available | pdf_uploads | mock_provider_calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| C1 upload, page-1 stop, recover, retry | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 1 | 0 |
| C3 ten requests, before dispatch/settlement | 100 | 100 | 90 | 10 | 0 | 0 | 0 | 0 | 10 | 0 | 0 |
| C3 admitted three dispatch, before settlement | 100 | 100 | 90 | 10 | unknown | 0 | 0 | 0 | 10 | 0 | 3 |
| C7 disconnect after dispatch, UNKNOWN | 100 | 100 | 30 | 70 | unknown | 0 | 0 | 0 | 70 | 0 | 1 |
| C7 reconnect + duplicate verified usage 18 | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| C9 reserve then settle | 200000 | 200000 | 135000 | 65000 | 120000 | 120000 | 0 | 15000 | 80000 | 0 | 1 |
| C11 file 1 (reserve 135000) | 200000 | 200000 | 135000 | 65000 | 120000 | 120000 | 0 | 15000 | 80000 | 1 | 1 |
| C11 file 2 (remaining plan reserve) | 200000 | 80000 | 80000 | 0 | 120000 | 80000 | 40000 | 0 | 0 | 2 | 2 |
| C11 retry, cumulative unchanged | 200000 | 0 | 0 | 0 | 240000 | 200000 | 40000 | 15000 | 0 | 2 | 2 |
| C11 edge exact first file | 200000 | 200000 | 200000 | 0 | 200000 | 200000 | 0 | 0 | 0 | 1 | 1 |
| C11 edge over first file | 200000 | 200000 | 200000 | 0 | 260000 | 200000 | 60000 | 0 | 0 | 1 | 1 |
| C11 edge exact, further upload blocked (cumulative) | 200000 | 0 | 0 | 0 | 200000 | 200000 | 0 | 0 | 0 | 1 | 1 |
| C11 edge over, further upload blocked (cumulative) | 200000 | 0 | 0 | 0 | 260000 | 200000 | 60000 | 0 | 0 | 1 | 1 |
| Upload-count file 1 | 200000 | 200000 | 40000 | 160000 | 40000 | 40000 | 0 | 0 | 160000 | 1 | 1 |
| Upload-count file 2 | 200000 | 160000 | 40000 | 120000 | 40000 | 40000 | 0 | 0 | 120000 | 2 | 2 |
| Upload-count file 3 | 200000 | 120000 | 40000 | 80000 | 40000 | 40000 | 0 | 0 | 80000 | 3 | 3 |
| Upload-count fourth blocked, zero delta | 200000 | 80000 | 0 | 80000 | 0 | 0 | 0 | 0 | 80000 | 3 | 3 |
| Upload-count old PDF Q&A (hold 30/use 18) | 200000 | 80000 | 30 | 79970 | 18 | 18 | 0 | 12 | 79982 | 3 | 4 |
| C19 one winner admitted; loser zero delta | 200000 | 80000 | 80000 | 0 | unknown | 0 | 0 | 0 | 0 | 1 | 1 |
| C19 winner completes, new-work deltas | 200000 | 80000 | 80000 | 0 | 120000 | 80000 | 40000 | 0 | 0 | 1 | 1 |
| C19 subsidy cap closed before either admission | 200000 | 80000 | 0 | 80000 | 0 | 0 | 0 | 0 | 80000 | 0 | 0 |

C1 must also assert exactly one version/job, pages `[1,2,3]`, zero duplicate page
numbers, and original content still readable. Upload-only ingestion never invokes AI.
C3 uses `threading.Barrier(10)` BEFORE admission, ten separate DB connections and
keys, ample operation slots (>=10). Block admitted dispatches with a release event
to inspect holds; never use a ten-party provider barrier when only three can enter.
Both simulated clients read the same period and 90/10 snapshot. Seven rejected
requests have zero provider calls, not merely zero charge.

C11 exact Vietnamese banner (Unicode, not the mojibake in the incoming prompt):

> Đã dùng 200.000/200.000 token. Lexora đã hỗ trợ 40.000 token. Còn 0 token trong kỳ này.

Both edge cases block further uploads but permit authenticated reads of the old PDF.
Fourth upload returns `UPLOAD_QUOTA_EXCEEDED` even with 80000 tokens; Q&A on an
existing file is independently admissible. C19 seeds 120000 previous plan charges
against 200000, but zero current upload count, then barrier-starts two devices needing
120000 each. Simulated remaining subsidy budget is 40000 and one right. Count only
the winner's new PDF. Closing the global simulated cap beforehand denies both with
zero new PDF count. Already admitted work must finish if the cap closes afterward.

### Model permissions and independent sub-buckets

| Case | granted | before_hold | held | available_during_hold | actual_used | plan_charged | lexora_subsidized | released | final_available | pdf_uploads | mock_provider_calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Free requests Pro | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |
| Plus requests Ultra | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |
| Expired plan | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |
| Inactive plan | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |
| Pro reserve 135000, Pro bucket only 100000 | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |
| Valid Pro, Pro bucket granted 150000 | 200000 | 200000 | 135000 | 65000 | 120000 | 120000 | 0 | 15000 | 80000 | 0 | 1 |
| Valid Ultra, Ultra bucket granted 150000 | 200000 | 200000 | 135000 | 65000 | 120000 | 120000 | 0 | 15000 | 80000 | 0 | 1 |
| vinai_offline on online ledger | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |

Valid Pro/Ultra sub-bucket snapshots: before=150000, held=135000,
available_during_hold=15000, charged=120000, released=15000, final=30000.
Total is charged 120000 ONCE, never 240000. Repeat final events and verify both
buckets remain unchanged. Permission failure is before reservation and dispatch.

### Idempotency and fault injection

Use an old ready PDF, granted 100, hold 30 and actual 18 unless stated otherwise.
Replay rows describe the original operation, not a second charge.

| Case / endpoint snapshot | granted | before_hold | held | available_during_hold | actual_used | plan_charged | lexora_subsidized | released | final_available | pdf_uploads | mock_provider_calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Concurrent same key, barrier start | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Changed payload 409 while original held | 100 | 70 | 30 | 70 | unknown | 0 | 0 | 0 | 70 | 0 | 0 |
| Lost ACK then retry | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Retry after rollover, original period | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Retry after rollover, new period untouched | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| Cancel before dispatch | 100 | 100 | 30 | 70 | 0 | 0 | 0 | 30 | 100 | 0 | 0 |
| Cancel after verified partial 18 | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Cancel partial with unused subsidy right | 100 | 100 | 100 | 0 | 18 | 18 | 0 | 82 | 82 | 0 | 1 |
| Worker loss after dispatch UNKNOWN | 100 | 100 | 30 | 70 | unknown | 0 | 0 | 0 | 70 | 0 | 1 |
| Duplicate event ID / duplicate final | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Out-of-order cumulative 12,6,18,12,18 | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Concurrent settlement callbacks, barrier | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Provider definitive no usage | 100 | 100 | 30 | 70 | 0 | 0 | 0 | 30 | 100 | 0 | 1 |

Same-key requests use independent connections and `threading.Barrier`; require
one operation ID, one attempt and provider record. Canonical fingerprint includes
version, operation type, model, scope and prompt; each changed field conflicts.
Retry lookup precedes period/quota checks. Replay after rollover returns the original
ID/period/result. Events are cumulative totals, never added as independent deltas.
Record event IDs and attempt IDs. Stale/foreign attempts cannot mutate a new attempt.
Cancellation with verified final partial usage releases the remainder and closes
unused subsidy rights. If dispatch outcome remains uncertain, retain UNKNOWN hold;
transport loss alone does not justify a refund or automatic redispatch.

### Authorization, rollover, upgrade and carry-over

Every authorization denial below is an independent attempt on an old ready PDF.
The pre-dispatch operation-cancel denial targets a held owner operation, whose hold
must remain unchanged. No foreign owner financial data appears in any response.

| Case | granted | before_hold | held | available_during_hold | actual_used | plan_charged | lexora_subsidized | released | final_available | pdf_uploads | mock_provider_calls |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| B reads /api/user/quota (B only) | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| B reads /api/user/usage (B only) | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| B lists /api/ai/operations (B only) | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| B GET A /api/ai/operations/{id} denied | 100 | 100 | 30 | 70 | unknown | 0 | 0 | 0 | 70 | 0 | 0 |
| B POST A /api/ai/operations/{id}/cancel denied | 100 | 100 | 30 | 70 | unknown | 0 | 0 | 0 | 70 | 0 | 0 |
| B creates against A version denied | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| Expired session read/create denied | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| Revoked document grant read/create denied | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| Missing CSRF create denied | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| Missing CSRF cancel denied | 100 | 100 | 30 | 70 | unknown | 0 | 0 | 0 | 70 | 0 | 0 |
| Late settlement, original month | 100 | 100 | 30 | 70 | 18 | 18 | 0 | 12 | 82 | 0 | 1 |
| Late settlement, new month untouched | 100 | 100 | 0 | 100 | 0 | 0 | 0 | 0 | 100 | 0 | 0 |
| Free prior subsidy history preserved at upgrade | 200000 | 0 | 0 | 0 | 240000 | 200000 | 40000 | 0 | 0 | 2 | 2 |
| Same-period Plus upgrade, target grant 500000 (cumulative) | 500000 | 300000 | 0 | 300000 | 240000 | 200000 | 40000 | 0 | 300000 | 2 | 2 |
| Upgrade new Plus period fixture | 500000 | 500000 | 0 | 500000 | 0 | 0 | 0 | 0 | 500000 | 0 | 0 |
| Carry-over abrupt proc.kill after page 1 | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 1 | 0 |
| Published orphan reconciliation | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |
| Isolated Day 03 grant revocation checklist | 200000 | 200000 | 0 | 200000 | 0 | 0 | 0 | 0 | 200000 | 0 | 0 |

Authorization matrix: run each of quota, usage, operation list/detail, create and
cancel with A/B, expired and revoked sessions. `/user/*` always derives identity
from session; inject A's IDs/query/body as B and still obtain only B data or denial.
Owner-hidden detail/cancel must be 404; expired session 401; missing/invalid CSRF
403 on writes; grant revocation follows Day 03 `ACCESS_REVOKED` contract. Validate
both body redaction and absence of DB/provider changes. Read endpoints need no CSRF.
Document grant does not confer access to another user's wallet or AI history.

Upgrade fixtures explicitly configure a target total grant of 500000; this is a
test input, not a claimed commercial Plus allowance. Same-period grant delta is
300000, prior plan charge stays 200000, and prior subsidy stays 40000: available
is exactly 300000, never 260000. `before_hold` here is the post-upgrade snapshot
before any new operation. Also verify the separate new-period fixture. Do not
infer a clawback from total usage or erase the original period's subsidy history.

## Execution design and Day 04 carry-over

1. Isolate every A case in a temporary SQLite database/private storage root with
   fixed clock and deterministic provider. Never reuse developer accounts/DBs.
2. Use real transactions and separate connections for races. Synchronize entry
   with `threading.Barrier`, bounded timeouts/futures and cleanup release events.
   Assert exact counts, balances, operation IDs, attempts, ledger and upload rows.
3. For abrupt termination start a subprocess worker without a worker-side `finally`
   or graceful stop flag. Parent observes committed page 1, calls `proc.kill()`,
   waits for exit, advances past lease expiry, starts replacement. Assert fenced
   late writes fail and pages/version/upload count remain unique. A bounded graceful
   `--max-pages-per-run` demo alone is insufficient evidence of crash safety.
4. Inject crash after private publish but before durable admission completion.
   Reconcile aged unreferenced published files as well as staging files. Preserve
   referenced originals and active files; no public retrieval of orphans. If no
   published-orphan reconciliation exists, report a defect rather than skipping.
5. Reset a SEPARATE Day 03 seed with a fresh active A-to-B document read grant;
   supply `LEXORA_DAY03_E2E_GRANT_ID`. Verify B can read, revoke as Admin with CSRF,
   inspect Back before reload, then reload/content/range/pages requests deny access;
   A remains readable. Never reuse that grant in never-granted isolation cases.

## Phase 3 browser handoff contract

`tests/test_day05_e2e.py` is authored now and gated by BOTH
`LEXORA_DAY05_PHASE=3` and `LEXORA_DAY05_E2E_ISOLATED=1`. Phase 1 permits only
syntax inspection/collection, not browser journeys or backend acceptance runs.
No authentication, authorization, quota or operation API interception is used.
The integrated backend uses the real ledger plus `MockAiProvider`, with a fresh
Free A/B seed. Seeded old ready PDF path is
`/app/notebooks/nb_minh_science/documents/doc_minh_light_color`.

Integration bindings inspected during Phase 2:

- `GET /api/user/quota`: `total.{granted,held,available,used}`, `lexora_subsidized`.
- `GET /api/user/usage`: `{operations, total, limit, offset}`. Required
  `GET /api/ai/operations` is currently missing (405); retain its failing checks.
- POST operation response/detail: top-level `{id,status,actual_tokens,result_text}`.
  Terminal success status `settled`; idempotency header retained across retries.
- Main fresh server: grant 200000, no holds/charges/subsidy; provider actuals
  Q&A=18, Translate=120; both cumulative resulting totals=138, available=199862.
- Distinct exhausted fixture server URL in `LEXORA_DAY05_E2E_SUBSIDY_BASE_URL`:
  same login identity; grant=200000, used=200000, subsidy=40000, held=0,
  available=0, two PDF upload rows and two settled translation operations.
  This read-only fixture proves display/read persistence; A C11 proves transitions.
- Reader controls: tab name starts `AI Gateway`, text input label
  `Đặt câu hỏi về tài liệu`, `Gửi câu hỏi mô phỏng`, and
  `Dịch thử PDF (Mô phỏng)`. Test IDs: `reader-quota-summary` and
  `account-quota-summary`. Account history lives in the `Tài khoản` section of
  `/app`; mobile navigation opens via `Mở thanh điều hướng`.
- Phase 2 user clarification supersedes the illustrative 500000 upgrade fixture:
  Plus grants 800000, previous plan use 200000 remains, subsidy 40000 remains,
  same-period available=600000 (never 560000). The acceptance test asserts this.

If final public schemas/control labels differ, update bindings only after review;
never relax balance/provider/idempotency/isolation assertions to accommodate bugs.
No new API setup/reset endpoint is assumed. The separate subsidy server is required
when Phase 3 is enabled; its absence fails, rather than silently skipping coverage.

Browser journeys: two independent authenticated A contexts (distinct cookies),
Q&A in window 1, Translate in window 2, synchronized quota refresh, reload persisted
operation/output, no extra POST on mount/reload, third B context with distinct
wallet fingerprint and no A history. Check logout then B login/Back before reload,
no leaked output/canvas/state. Light/Dark at 1440/390/375 verify actual DOM theme,
overflow, keyboard reachability, and screenshots; screenshots still need human
review for contrast and clipping beyond geometry assertions.

## Run and release criteria

After integration, write and run `tests/test_day05_acceptance_qa.py` against these
frozen expectations; record any approved requirement changes separately. Then on
disposable main and subsidy servers:

```powershell
$env:LEXORA_DAY05_PHASE = '3'
$env:LEXORA_DAY05_E2E_ISOLATED = '1'
$env:LEXORA_E2E_BASE_URL = 'http://127.0.0.1:3015'
$env:LEXORA_DAY05_E2E_SUBSIDY_BASE_URL = 'http://127.0.0.1:3016'
.\.runtime\Scripts\python.exe -m pytest tests/test_day05_e2e.py -v
```

Run unchanged Day 02/03/04 regressions, including isolated grant-revocation E2E,
then the appropriate full regression/static checks with Dev. Release requires all
mandatory cases executed, zero open critical/high defects, no weakened assertions,
exact financial/provider evidence and explicit skip accounting. A gated skip or a
simulated C19 race is never reported as live desktop/multi-host/provider proof.
Save sanitized requests, balances, DB row counts, mock call records and screenshots
in the final report. Do not include session cookies, CSRF secrets or real PDFs.
