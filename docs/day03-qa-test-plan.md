# Lexora Day 03 — independent QA test plan

Owner: Agent 2 BA/QA. Technical Lead & Architect: Neon Antigravity. Date: 2026-12-19 (Asia/Saigon).

Status: Phase 0/1/2 preparation. Syntax, lint and collection verified; **no functional pass or live browser execution is claimed**. Production implementation is being developed concurrently. Only this plan, `tests/test_day03_library_qa.py`, and `tests/test_day03_e2e.py` are QA-owned. Existing tests remain unchanged. No subagents, production edits or git push.

## Sources and tooling evidence

Read `docs/day02-qa-test-plan.md`, `tests/test_web_auth_rbac.py`, and `tests/test_web_e2e_day02.py`. Retain real Dev IdP redirects, server-side assertions, disposable SQLite, CSRF headers, Chromium/installed Chrome fallback, and explicit evidence limits. Day 02 results are historical and are not Day 03 regression results.

The user-supplied Architect API contract is the acceptance baseline. The library sources appeared during QA preparation; read-only inspection of `lexora_web/library/schema.py`, `schemas.py`, `router.py`, `policy.py`, `service.py`, and `storage.py` supplies implementation mappings, **not independent Architect approval of unspecified business behavior**. No separate Day 03 contract document was found in the initial repository scan.

Mandatory skill readability: `C:\Users\ADMIN\.codex\skills\ui-ux-pro-max\SKILL.md` is readable (PowerShell read exit 0). Applied its focused UX review guidance. Command `python C:\Users\ADMIN\.codex\skills\ui-ux-pro-max\scripts\search.py "keyboard focus modal" --domain ux -n 2` exited 0; verified `ux` results from `ux-guidelines.csv`: Interaction / Focus States; Accessibility / Focus Not Obscured (Enhanced). Visible focus applies to all interactive controls. The enhanced fully-unobscured criterion is AAA and is not presented as an AA requirement. Web measurements use CSS pixels.

Mandatory global tool invocation:

```json
{"tool":"mcp__shadcn__search_items_in_registries","arguments":{"registries":["@shadcn"],"query":"dialog","limit":3}}
```

Actual returned response:

```json
{"content":[{"type":"text","text":"MCP tool call cancelled: interactive approval is unavailable in exec mode"}],"isError":true}
```

The call was attempted; registry search success is blocked by the tool approval mechanism. No dialog results were returned or inferred. This tooling limitation does not block authoring the authorized QA files.

## Fixtures, contracts and test oracle

| Principal | Identity | Private library seeds |
|---|---|---|
| A | `usr_minh`, `minh.nguyen@lexora.local` | `nb_minh_science`; `doc_minh_light_color`; `ver_minh_light_v1`, `ver_minh_light_v2`; `prog_minh_light_v1`; `cit_minh_light_1`, `cit_minh_light_2` |
| B | `usr_lan`, `lan.vo@lexora.local` | `nb_lan_econ`; `doc_lan_market_days`; `ver_lan_market_v1`; `prog_lan_market_v1`; `cit_lan_market_1` |
| Admin | `usr_an_admin`, `an.pham@lexora.local` | Administrative operations do not confer private-library read access |
| Staff | `usr_linh`, `linh.tran@lexora.local` | Operational grants do not confer private-library read access |

Each HTTP test creates its own application, DB and `LEXORA_PRIVATE_STORAGE_DIR` under `tmp_path`. Two independent `TestClient` instances A/B have separate cookie jars and distinct real sessions; Admin and Guest use additional independent clients. No production library repository/service helper is imported to decide expected results. SQL setup and queries observe the underlying schema directly. Same-name isolation updates both accounts only inside that disposable DB; their immutable IDs remain distinct.

Observed schema mapping: `notebooks`, `documents`, `document_versions`, `document_processing_progress`, `citations`, `resource_access_grants`. Progress/citations bind through `document_version_id`. Grant fixtures use `resource_type='document'`, A as owner, B as grantee, `permission='read'`, and finite expiry; grants are inserted only in disposable test databases. Observed citation binding is `cit_minh_light_1` → V1 and `cit_minh_light_2` → V2; B's citation → B V1. This mapping was unspecified in the prompt and must be confirmed at handoff. Public list envelopes use `notebooks`, `documents`, `versions`, `citations`; notebook mutations use `title`. Audit resource identifiers live in `metadata.resource_id`; correlation uses the response `X-Request-ID` and `metadata.request_id` rather than assuming `resource` is a URL.

| Requesting principal | Expected status / code | Required denial evidence |
|---|---|---|
| Guest | 401 | No protected content returned |
| Owner | 200; notebook create 201; permitted rename 200 | Only own resources plus explicit active grants |
| Never-granted non-owner User | 404 / `RESOURCE_NOT_FOUND` | `decision=deny`, `reason=RESOURCE_OWNERSHIP_MISMATCH`, actor/resource/request correlation |
| Revoked/expired-grant non-owner User | 403 / `ACCESS_REVOKED` | `decision=deny`, `reason=ACCESS_REVOKED`, same correlation |
| Staff/Admin reading another user's private resource | 403 / `RESOURCE_ACCESS_DENIED` | `decision=deny`, `reason=RESOURCE_ACCESS_DENIED`, same correlation |

Supported boundary URLs: GET/POST `/api/notebooks`; GET/PATCH `/api/notebooks/{id}`; GET `/api/notebooks/{id}/documents`, `/api/documents`, `/api/documents/{id}`, `/api/documents/{id}/versions`, `/api/document-versions/{id}`, `/api/document-versions/{id}/content`, `/api/document-versions/{id}/progress`, `/api/document-versions/{id}/citations`, `/api/citations/{id}`; POST `/api/admin/resource-grants/{id}/revoke` and `/api/admin/users/{id}/revoke-sessions`.

Content oracle: PDF signature and media type; exact 64-byte response for `Range: bytes=0-63`; 206 with exact Content-Range/Length; `?download=1` attachment with identical bytes; `Cache-Control` contains `no-store` and `private`; `X-Frame-Options: DENY`. Unsatisfiable Range expects 416 and total length. Authorization executes even for Range, old URLs and conditional requests. Already downloaded bytes cannot be recalled; revocation must prevent new retrieval and remove protected application state on refresh/back.

Leak oracle: deny responses and audit rows must exclude storage keys, filesystem paths, PDF markers and seeded citation excerpts; scan actual seeded sensitive field values as well as common path/traceback markers. Public metadata must omit storage fields. Static-path probes cover guessed `/static`, `/storage`, `/uploads`, `/public`, and root storage-key paths. Phase 3 must additionally probe the real frontend origin, since backend TestClient alone cannot prove absence of a Next static leak. These checks are targeted and are not a blanket proof against every possible log sink.

## Requirement Traceability Matrix

There are **77 requirements**: 37 library/security, 15 regression, 25 UX. All are required for final Day 03 acceptance. Status of every row at this handoff is **Not run**. `API` means the named function in `test_day03_library_qa.py`; `E2E` means the prepared functions in `test_day03_e2e.py`; `Manual` means a specified Phase 3 inspection, not implemented automation or a passed result. Combined FK IDs are distinct parametrizations of one independent test.

| ID | Business rule and observable acceptance | Coverage / evidence required |
|---|---|---|
| OWN-01 | A/B notebook lists contain own seeds and exclude the other's seeds | API `test_OWN_01_owner_lists`; E2E `test_dual_library_and_old_url_isolation` |
| OWN-02 | Create binds server identity; owner spoof cannot assign B; missing CSRF denied | API `test_OWN_02_create_binds_authenticated_owner`; DB owner query |
| OWN-03 | Owner rename persists; B rename is 404 and cannot alter A's row | API `test_OWN_03_rename_only_owner` |
| OWN-04 | Guest cannot list/read/create/rename private library resources | API `test_OWN_04_guest_all_routes`, including all nested GET endpoints |
| OWN-05 | Never-granted B opening A notebook/detail children gets 404 and ownership denial audit | API `test_OWN_05_nonowner_details_and_audit` |
| OWN-06 | Staff/Admin cannot use role privilege to read A's private notebook or descendants | API `test_OWN_06_privileged_roles_not_owners`, both roles, every resource path |
| OWN-07 | Two equal display names never merge libraries, sessions or access | API `test_OWN_07_identical_names`; isolated DB fixture |
| OWN-08 | Document owner must match notebook owner through composite FK | API `test_OWN_08_09_10_composite_fk[OWN-08-document]` |
| OWN-09 | Version owner must match document owner through composite FK | Same function `[OWN-09-version]` |
| OWN-10 | Citation and progress owners must each match version owner through composite FK | Same function `[OWN-10-citation]` and `[OWN-10-progress]` |
| DOC-01 | Global and notebook-scoped document lists remain account-isolated | API `test_DOC_01_lists` |
| DOC-02 | Owner detail readable; non-owner 404 with audit; no storage metadata | API `test_DOC_02_document_detail` |
| DOC-03 | Versions list and V1/V2 details stay within document ownership | API `test_DOC_03_versions` |
| DOC-04 | Private PDFs delivered only after real authentication/resource authorization | API `test_DOC_04_private_pdf`, A V1/V2 and B V1 positive controls |
| DOC-05 | Range returns exact authorized bytes; Range cannot bypass ownership | API `test_DOC_05_range` |
| DOC-06 | Download has safe attachment disposition; copied download URL remains private | API `test_DOC_06_download` |
| DOC-07 | Full/Range/download responses have private no-store caching and DENY framing | API `test_DOC_07_cache_and_frame_headers`, three variants |
| DOC-08 | No storage-key/path metadata and no unauthenticated static PDF route | API `test_DOC_08_no_storage_metadata_or_static_leak`; Phase 3 frontend-origin static probes/manual deployment mapping |
| DOC-09 | Unknown version safe 404; out-of-bounds Range safe 416, no sensitive errors | API `test_DOC_09_missing_and_invalid_range` |
| DOC-10 | Both directions isolated; spoofed owner/header/role never elevates access | API `test_DOC_10_bidirectional_isolation_and_spoofing` |
| SRC-01 | Each owner reads its seeded progress, not another account's progress | API `test_SRC_01_own_progress` |
| SRC-02 | Cross-account progress denied in both directions and audited | API `test_SRC_02_progress_isolation` |
| SRC-03 | V1 progress does not appear on V2; DB version binding retained | API `test_SRC_03_progress_version_binding` |
| SRC-04 | Citations list contains exactly citations for the requested authorized version | API `test_SRC_04_own_citation_lists`, A V1/V2 and B V1 |
| SRC-05 | Direct citation IDs cannot bypass ownership; owner positive controls | API `test_SRC_05_citation_direct_isolation` |
| SRC-06 | Citations retain exact version identity across V1/V2; no stale cross-version list | API `test_SRC_06_citation_version_binding`; DB binding queries |
| SRC-07 | Progress/citation denials and audit contain no excerpts/paths/PDF/storage keys | API `test_SRC_07_no_error_or_audit_sensitive_content` |
| SRC-08 | Unknown source/citation/version IDs produce sanitized RESOURCE_NOT_FOUND | API `test_SRC_08_unknown_source_safe` |
| REV-01 | Active grant works; Admin revoke blocks next request in same B session | API `test_REV_01_active_grant_then_revoke` |
| REV-02 | Expired grant yields ACCESS_REVOKED rather than ownership 404 or content | API `test_REV_02_expired_grant` |
| REV-03 | permission_version bump invalidates already issued session on all library paths | API `test_REV_03_permission_version` |
| REV-04 | Admin revoke-sessions advances permission_version and invalidates two active A clients | API `test_REV_04_admin_revoke_all_sessions`; E2E session revocation |
| REV-05 | Previously valid content/detail/download URLs and Range stop after grant revoke | API `test_REV_05_old_urls_range_download` |
| REV-06 | Refresh/conditional request cannot revive access; browser back exposes no protected state | API `test_REV_06_refresh_conditional_replay`; E2E `test_active_reader_session_revocation_refresh_back`, `test_resource_grant_revocation_browser_back` |
| REV-07 | Admin revoke recorded with actor/time/grant; subsequent denial correlated and sanitized | API `test_REV_07_audit_evidence` |
| REV-08 | Grant revoke leaves owner and B's own PDF intact; A session revocation leaves B intact | API `test_REV_08_other_users_unaffected`; dual-context E2E |
| REV-09 | Guest/User/Staff cannot revoke; missing/wrong/cross-site CSRF cannot revoke as Admin | API `test_REV_09_revoke_requires_admin_and_csrf`; final positive reads prove no unauthorized effect |
| REG-01 | Protected Day 02 APIs still reject Guest | Existing `test_AUTH_01_guest` |
| REG-02 | Real Dev IdP login/role landing, session rotation and cookie attributes retained | Existing `test_AUTH_02_oidc_rotation` |
| REG-03 | Invalid OIDC claims, callback state/code replay and production unsafe config fail closed | Existing AUTH-03 tests in `test_web_auth_rbac.py` |
| REG-04 | Expired session denied; logout/replay and permission-version revocation retained | Existing `test_AUTH_04_expired`, `test_AUTH_05_logout` |
| REG-05 | User direct Admin and Staff APIs denied regardless of client state | Existing RBAC-01/RBAC-04/RBAC-05 tests |
| REG-06 | Staff direct Admin denied; active, expired and revoked scoped grants enforced | Existing RBAC-02/RBAC-06 tests |
| REG-07 | Admin authorized workspace/management reads and forbidden route guard retained | Existing RBAC-03/RBAC-04 tests; Day 02 UI-05/UI-12 |
| REG-08 | U02 read-only platform validation and OS/architecture matching retained | Existing `test_releases_u02.py`, REL-01/REL-06/REL-07/REL-15 |
| REG-09 | U02 channel, publication and revocation filtering retained | Existing release REL-04/REL-05/REL-08/REL-09/REL-12 |
| REG-10 | U02 SemVer precedence and no-downgrade retained | Existing release REL-02/REL-03/REL-10/REL-11 |
| REG-11 | U02 URL allowlist, response metadata, fallback and service errors retained | Existing release REL-01/REL-13/REL-14/REL-15 |
| REG-12 | Landing science interactions/sections/CTAs retain working rendering and no errors | Existing Day 02 UI-01/UI-03 |
| REG-13 | Existing User model selector/Desktop release check and Staff acknowledgement work | Existing Day 02 UI-04/UI-06 |
| REG-14 | Existing loading/error/empty, mobile, overflow, keyboard and reduced motion retained | Existing Day 02 UI-02/UI-07/UI-08/UI-09/UI-10 |
| REG-15 | Vietnamese diacritics, logout/protected routing and role isolation retained | Existing Day 02 UI-03/UI-11/UI-12 |
| UI-01 | Library opens as recognizable notebook folders; each card shows title and document count | Manual A/B folder screenshot + count against API |
| UI-02 | Create folder is keyboard-operable, validates empty/overlong titles, shows new folder | Manual UI create/validation + API OWN-02 |
| UI-03 | Rename folder persists after reload; cancel and validation do not mutate it | Manual rename/cancel/reload + API OWN-03 |
| UI-04 | Folder open/back/breadcrumb retains correct location and account state | Manual navigation; E2E library-reader navigation scaffold |
| UI-05 | Search/sort/filter affect current user's results; no-match recoverable | Manual search/clear/sort/filter vs isolated API results |
| UI-06 | Loading, empty, retryable error and unavailable-resource states are distinct and accessible | Manual throttled load/controlled outage; assert no stale content |
| UI-07 | Reader opens authorized document with readable PDF and workspace layout | E2E `open_reader`; manual actual rendered page and text inspection |
| UI-08 | Version selector updates PDF, progress, citations together; V1 state never leaks into V2 | Manual V1/V2 switch vs DOC-03/SRC-03/SRC-06 API evidence |
| UI-09 | Citation selection resolves page/source reference in current version; excerpts readable | Manual both A citations and B citation, valid page/reference |
| UI-10 | Reader progress/status reflects current version and handles processing/failure cleanly | Manual seeded/controlled processing states + SRC-01/03 |
| UI-11 | Reader denial/revocation removes PDF/excerpts with actionable VI/EN message on reload/back | Prepared E2E revoked-reader helpers; manual open reader next-action behavior |
| UI-12 | Admin dashboard/users/grants/audit usable without private PDF preview or excerpt leaks | Existing Day 02 Admin E2E + manual resource revoke/audit UI |
| UI-13 | Staff dashboard shows only operational scope and never private PDF content | Existing Day 02 Staff E2E + manual private-link attempt |
| UI-14 | Light theme maintains readable text, boundaries and focus across all role screens | Manual screenshots and contrast measurement, Library/Reader/Admin/Staff |
| UI-15 | Dark theme preserves independent contrast, modal scrim, disabled/focus/error readability | Manual independent dark-theme measurement on same screens |
| UI-16 | VI copy has correct diacritics/no mojibake/truncation; all primary flows localize | Manual Library/Reader/Admin/Staff VI; retain Day 02 UI-11 |
| UI-17 | EN labels/errors match semantics, fit controls and persist selected locale on reload | Manual same flows in EN, locale switch/reload |
| UI-18 | 1920/1440 desktop layouts preserve hierarchy and readable measure without overflow | E2E responsive parametrizations + manual role screenshots |
| UI-19 | 1366/1280 desktop layouts keep actions, panels and dialogs usable | E2E responsive parametrizations + manual screenshots |
| UI-20 | 768 tablet layout adapts navigation/reader panels without overlapping controls | E2E 768 parametrization + manual panel/navigation operations |
| UI-21 | 390/375 phone layouts wrap text, contain dialogs and expose navigation/actions | E2E 390/375 parametrizations + manual small-screen operations |
| UI-22 | Tab/Shift-Tab/Enter/Escape operate folders, menus/dialogs and Reader; focus restored | Manual complete keyboard journey; visible indicator, no trap, overlay does not hide focus |
| UI-23 | Semantic landmarks/headings/labels, status announcements, contrast and zoom are usable | Manual screen-reader, contrast, 200%/400% zoom, reduced motion; retain Day 02 keyboard test |
| UI-24 | Logout then B login clears A's library/PDF/citation state, including browser back | E2E `test_logout_account_switch_back_has_no_previous_identity`; inspect DOM/storage/network across identity switch |
| UI-25 | Emerald brand tokens, typography/icons, spacing and interaction states consistent | Manual compare Library/Reader/Admin/Staff in both themes; approved design baseline required |

UI verification matrix: all four surfaces (Library, Reader, Admin, Staff) × light/dark × VI/EN × widths 1920/1440/1366/1280/768/390/375. Capture screenshot and viewport/theme/locale/role metadata for every combination; perform complete keyboard and screen-reader flows in each theme/locale, then responsive spot checks of dialogs and reader panels at each width. The E2E scaffold currently automates only Library/Reader width checks; dashboard themes/locales, focus management, visual brand and full accessibility remain manual Phase 3 work. Do not mark those rows passed from overflow checks alone.

## Execution, sequencing and reporting

Phase 0: tooling verification and source alignment. Phase 1: complete RTM, independent fixture design and negative security oracle. Phase 2: author tests, syntax/lint/collection only while implementation changes. Phase 3: after Architect confirms integrated server readiness, inspect final mappings, run isolated API/DB suite, then run E2E and Day 02 regressions. No Day 03 suite assertion has run in Phase 2.

Preparation evidence:

- `python -m py_compile tests/test_day03_library_qa.py tests/test_day03_e2e.py`: exit 0.
- `.venv/Scripts/ruff.exe check tests/test_day03_library_qa.py tests/test_day03_e2e.py`: all checks passed.
- System Python lacks pytest (`No module named pytest`); no dependency installation performed.
- `.runtime/Scripts/python.exe -m pytest tests/test_day03_library_qa.py tests/test_day03_e2e.py --collect-only -q -p no:cacheprovider`: **52 cases collected**, 41 API/DB and 11 E2E parametrizations. Collection does not execute fixtures or acceptance assertions. Existing Starlette/httpx deprecation warning observed.

After the Developer handoff, use a fresh workspace-local pytest temp directory (never an existing data directory):

```powershell
.runtime/Scripts/python.exe -m pytest tests/test_day03_library_qa.py -v --tb=short --basetemp=tmp/qa-day03-api-run-01 -p no:cacheprovider
.runtime/Scripts/python.exe -m pytest tests/test_web_auth_rbac.py tests/test_releases_u02.py -v --tb=short --basetemp=tmp/qa-day03-regression-run-01 -p no:cacheprovider
```

Phase 3 E2E requires a disposable seeded backend and frontend pointing to that same backend, `LEXORA_DAY03_PHASE=3`, `LEXORA_DAY03_E2E_ISOLATED=1`, and `LEXORA_E2E_BASE_URL`. Without the phase opt-in, the new E2E fixture explicitly skips; with opt-in, unavailable services fail. Missing Playwright/browser dependencies are errors. Do not execute against an ordinary shared development database: the revocation journeys intentionally revoke sessions/grants.

Run the normal isolation/width/logout/session suite first on a fresh server with no A→B grant:

```powershell
$env:LEXORA_DAY03_PHASE = '3'
$env:LEXORA_DAY03_E2E_ISOLATED = '1'
$env:LEXORA_E2E_BASE_URL = 'http://127.0.0.1:3000'
.runtime/Scripts/python.exe -m pytest tests/test_day03_e2e.py -k 'not resource_grant_revocation' -v --tb=short -p no:cacheprovider
```

Then reset/reseed that disposable server through its approved setup process, add one finite A→B read grant on `doc_minh_light_color`, set `LEXORA_DAY03_E2E_GRANT_ID` to that fixture's ID, and run only `test_resource_grant_revocation_browser_back`. Its precondition conflicts intentionally with the never-granted isolation journey; do not run both against the same unchanged seed. Finally reset the disposable server before running `tests/test_web_e2e_day02.py` so historical UI fixtures are not affected by revoked sessions/grants.

Reader navigation currently opens the seeded folder with Enter using its accessible name, then follows a visible link whose href contains `doc_minh_light_color`; denied-reader state expects an accessible alert. These selectors match read-only inspection of the emerging UI; confirm final route and accessible markup before Phase 3. Browser checks must observe back-restored state **before reloading**, to expose stale protected rendering. For canvas-based reader implementations, confirm a reader-specific canvas locator rather than unrelated decorative canvases. These helpers are prepared structure, not claims that UI integration is complete.

Handoff questions: Architect confirmation of observed citation-to-version mapping, final UI route/alert contracts, successful global shadcn search when interactive approval is available, final private-storage deployment mapping, and integrated server availability. No mandatory HTTP authorization expectation should be relaxed to fit the implementation. Any mismatch becomes a defect or an explicit Architect contract decision.

Record each run with timestamp, command, commit/worktree status, seed/build identity, counts (passed/failed/skipped/blocked), RTM IDs, sanitized failure evidence, and defect severity/reproduction/expected/actual. Security acceptance requires zero cross-account content, ownership FK bypass, stale-session content retrieval or sensitive denial/audit leaks. Frontend-origin static access, browser-state revocation and all manual UX rows must have their own evidence before sign-off. Current handoff has no confirmed execution defects because functional execution has not begun.
