# Lexora Day 02 — QA Test Plan

**Date:** 19/12/2026 · **Session:** `lexora-day02-ba-qa` · **Owner:** Agent 2, BA/QA and Automation Test Engineer

**Status:** Planning baseline; no test execution or implementation completion is claimed here. Scope of this phase is this document only.

## 1. Sources, scope, and contract status

Independently read source-of-truth documents:

| Source | Requirement basis and limits |
|---|---|
| [README.md](../README.md) | Day 01 Desktop baseline, existing local reader, future multi-user Web, role checks and Desktop release lookup targets. The reported 246 Python passes are historical evidence, not Day 02 results. |
| [progress.md](progress.md) | 19/12 milestone: three role-based screens, login sessions, and U02 distinguishing OS, architecture, channel, and installed version. Desktop consumption of the API is a later 22/12 milestone. |
| [vision.md](vision.md) | User/Staff/Admin boundaries; server authorization on every operation; Staff denied PDF content, pricing/model changes and self-grants by default; revocation affects open sessions; Admin audit actor/time/reason/before/after; Demo and Production isolation, independent of Stable/Beta channels. |
| [desktop.md](desktop.md) | Windows x64 1.2.0 compatibility baseline, existing local library and offline reading. Day 02 must not imply automatic installation or new packaged release delivery. |
| Day 02 task instruction | Authentication/session management; Guest/User/Staff/Admin RBAC; `/app`, `/admin`, `/staff`; `GET /v1/releases/latest`; Dantora-inspired landing; accessibility/responsive; mandatory negative authorization and release-selection rules below. |

The four documents do not define authentication endpoint names, session lifetimes, Staff grant schema, U02 parameter/response names, exact supported platforms, or a Dantora visual reference. Proposed contracts below make the plan executable once aligned with implementation. They are **QA proposals**, not claims about existing APIs. Record any agreed mapping in execution evidence; unresolved contracts block the affected case from being marked Passed. Do not silently weaken a mandatory security rule to accommodate implementation behavior.

Included: authentication and session lifecycle; server-side authorization; three workspace shells and route guards; read-only release metadata selection; landing structure, functional CTAs, accessibility and responsive behavior. Excluded: installer execution, automatic update/download, signing pipeline, token billing, library isolation implementation scheduled for 20/12, RAG, invitations/subscriptions and production deployment. Staff resource-scope tests use support fixtures and do not claim full library-isolation coverage.

### Skill verification

Read `C:\Users\ADMIN\.agents\skills\ui-ux-pro-max\SKILL.md`. Attempted the requested `python ...` command; `python` was not available on PATH. Successfully ran the identical script/query using the existing project interpreter, without installing anything:

```powershell
& ".runtime\Scripts\python.exe" "C:\Users\ADMIN\.agents\skills\ui-ux-pro-max\scripts\search.py" "accessible authentication focus visible" --domain ux -n 2
```

Exit code: **0**. Domain: **ux**; source: `ux-guidelines.csv`; two verified relevant results: **Accessible Authentication (Minimum)** (Security / Accessibility, All platforms) and **Compact Control Semantics** (Accessibility, Web). Apply password-manager/paste support, no cognitive-only authentication barrier, native control semantics, accessible names/states, keyboard operation and visible focus. Web checks use CSS pixels; native-app point/dp guidance is not treated as a web requirement. These local recommendations supplement the acceptance criteria; no external visual reference was inspected.

## 2. Requirement Traceability Matrix (RTM)

All rows target **Day 02, 19/12/2026**. Case IDs are defined by this plan; all are required, with 38 unique cases total.

| Requirement | Source | Acceptance criteria | Test coverage | Primary evidence |
|---|---|---|---|---|
| D02-AUTH — Authentication & Session Management | progress; task | AC-A01–A05 | AUTH-01–AUTH-05; UI-02, UI-04, UI-08 | pytest auth/session integration; Playwright login/session flows |
| D02-RBAC — server-side Guest/User/Staff/Admin authorization | vision; task | AC-R01–R06 | RBAC-01–RBAC-06; UI-02–UI-04 | pytest real authorization boundary; browser direct-route checks |
| D02-WS — three role-based workspaces | progress; vision; task | AC-W01–W03 | AUTH-01; RBAC-01–RBAC-06; UI-02–UI-04 | Playwright navigation/reload and API assertions |
| D02-U02 — read-only `GET /v1/releases/latest` | progress; README; desktop; task | AC-L01–L10 | REL-01–REL-15; UI-12 | pytest candidate/filter/schema tests plus running API smoke |
| D02-LANDING — Dantora-inspired landing page | task | AC-U01–U02 | UI-01, UI-05, UI-06, UI-11, UI-12 | Playwright/screenshots; manual visual review |
| D02-A11Y — accessible authentication, keyboard, semantics, responsive layout | task; verified skill guidance | AC-U03–U07 | AUTH-02; UI-05–UI-12 | Playwright checks plus manual keyboard/screen-reader/contrast review |

## 3. Detailed acceptance criteria

### Authentication and sessions

- **AC-A01 — Valid login:** Active User, Staff and Admin authenticate through the real service and receive a server-recognized session. Default destinations are `/app`, `/staff` and `/admin` respectively. Credentials and session secrets never appear in URLs, rendered markup, error bodies or logs collected as evidence. Reload retains the session within its valid lifetime.
- **AC-A02 — Invalid credentials:** Wrong password, unknown account and disabled account cannot establish a session. Responses use a consistent, non-enumerating message; forms retain actionable field errors. Malformed input is rejected without a server error. Existing valid sessions must not accidentally transfer to another identity.
- **AC-A03 — Expiry and tampering:** Missing, malformed, forged, expired or revoked credentials fail protected APIs with `401`; stale browser sessions return to sign-in without exposing workspace data. Check configured expiry boundaries with a controlled clock. A refresh path, if implemented, must not revive a revoked session or silently extend a hard expiry.
- **AC-A04 — Logout:** Logout invalidates the server-recognized credential. Replaying a captured pre-logout credential fails; browser back, reload and another tab cannot recover protected data. Repeated logout is safe and does not create a session. Cookie removal alone is insufficient.
- **AC-A05 — Session integrity:** Login rotates any pre-authentication session identifier. Adopted cookie sessions use HttpOnly, Secure on HTTPS, documented SameSite policy and CSRF protection on unsafe operations. Bearer sessions require signature/issuer/audience/expiry checks and a documented revocation mechanism; browser storage/exposure is reviewed. Cross-origin requests cannot obtain authenticated protected responses through permissive CORS. Select and document the actual session model before execution.

### Authorization and workspaces

- **AC-R01 — Deny by default:** Every protected API authorizes at the server for every request, independent of UI controls, client routing, request role fields or local storage. Missing authentication is `401`; an authenticated principal without permission is `403`. Unknown roles/actions/resources and missing grants never inherit access. Unsupported HTTP methods may use `405` and must never mutate data.
- **AC-R02 — Normal User boundary (mandatory):** A valid normal User calling any existing Admin API directly receives **403**, including requests made outside the UI and requests with forged role headers/body/claims. No Admin payload or side effect occurs.
- **AC-R03 — Staff boundary (mandatory):** A valid Staff principal calling an Admin API receives **403**, including Staff with an otherwise valid support grant. Staff cannot self-grant, modify roles/prices/models or read PDF content by default. A support grant never makes Staff an Admin.
- **AC-R04 — Scoped, time-limited grants (mandatory):** A server-side grant identifies grantee, allowed action(s), resource scope and a finite validity interval. Only the matching action/resource during that interval is allowed. Proposed interval is `starts_at <= now < expires_at`; test immediately before, at and after both boundaries. Wrong grantee, missing expiry, wrong resource/action, future, expired and revoked grants are denied. Revocation and expiry apply on the next request in an already open session.
- **AC-R05 — Admin and audit:** Active Admin can perform explicitly permitted Admin operations; role alone does not bypass account suspension or session expiry. Successful privileged state changes record actor, UTC timestamp, reason and before/after values. Audit evidence contains no session secrets. Test in a disposable environment with reversible data.
- **AC-R06 — Environment separation:** Demo/Production configuration must not alter application release channel authorization. An environment label or client toggle cannot elevate permissions or obtain restricted release metadata.
- **AC-W01 — User workspace:** `/app` shows the signed-in User identity, User navigation and clear session controls; ordinary Users cannot enter `/admin` or `/staff` by link, direct URL, reload or back navigation.
- **AC-W02 — Staff workspace:** `/staff` shows support work within current grants and useful no-permission/expired-grant states; direct `/admin` remains inaccessible, and API protection remains effective after UI manipulation.
- **AC-W03 — Admin workspace:** `/admin` is available to active Admin and has a distinct Admin shell. Guests must authenticate. This plan does not assume that Admin inherits `/app` or `/staff`, or that Staff inherits `/app`; cross-workspace inheritance requires an explicit permission policy and otherwise defaults to deny.

### U02 release lookup

- **AC-L01 — Read-only contract:** `GET /v1/releases/latest` accepts OS, architecture, channel and installed version, validates inputs, and performs no writes, download, install or shell execution. Proposed query keys are `os`, `arch`, `channel`, `current_version`. Agree supported values, casing, defaults, status codes and response schema before execution. Use explicit parameters in all isolation tests.
- **AC-L02 — Exact platform match:** Only candidates matching both OS and architecture are eligible. No fallback to an incompatible artifact, even when that artifact is newer. A valid but unsupported combination has a documented empty result, not an arbitrary download.
- **AC-L03 — Channel isolation (mandatory):** Stable **NEVER** receives Beta or Internal, including prerelease versions mislabeled as Stable. Beta never receives Internal. Internal requires explicit server authorization; authentication or being Staff/Admin alone is not assumed sufficient. Provisional safest policy is exact-channel selection, public Stable, explicitly entitled Beta/Internal. A different approved Beta-to-Stable policy requires dedicated assertions and must preserve these mandatory exclusions.
- **AC-L04 — Published and active only (mandatory):** Exclude drafts, unpublished, future-published, revoked and otherwise ineligible releases before selecting the latest. A formerly cached eligible record must stop being served once revoked/unpublished. Restricted metadata and URLs must not leak in error or empty results.
- **AC-L05 — Semantic precedence (mandatory):** Use SemVer precedence, not string or publication-date sorting: **1.10.0 > 1.9.0**; numeric prerelease identifiers compare numerically; a final version exceeds its prereleases. Build metadata does not increase precedence. Invalid stored versions fail closed and are diagnosed without crashing the lookup.
- **AC-L06 — No downgrade (mandatory):** Suggest an update only when the eligible version has strictly greater SemVer precedence than the installed version. Equal/current-ahead/build-only differences yield no update and no actionable downgrade URL. A prerelease client ahead of Stable must not be pushed backward.
- **AC-L07 — Safe URL only (mandatory):** Every returned actionable download URL uses HTTPS and an explicitly configured allowlisted host, validated by parsed hostname rather than string prefix/suffix tricks. Reject HTTP, script/file/data schemes, credentials, unapproved ports/hosts, deceptive subdomains, loopback/IP targets unless explicitly permitted (not permitted by this fixture policy), and missing hosts. Percent encoding or mixed casing must not bypass validation. Unsafe candidates are excluded, with no unsafe URL in the payload. If redirects are supported, all followed targets must obey the same policy; otherwise redirects are disallowed.
- **AC-L08 — Useful payload:** An update response identifies the selected version, exact platform/channel and safe download URL, with a consistent update/no-update state. If schema includes mandatory/notes/checksum/minimum-version fields, validate their types and consistency. Empty/error results cannot masquerade as an available update. Minimum supported schema fields must be agreed before execution.
- **AC-L09 — Determinism and isolation:** Repeated requests against an unchanged catalog return the same winner. Tie handling for equal SemVer precedence is documented. Cache keys vary by platform, channel, current version and authorization entitlement, or responses are not shared-cacheable. Anonymous/Stable requests never reuse restricted cached responses.
- **AC-L10 — Robust errors:** Missing/malformed/unknown inputs produce a documented validation or empty response, never `500`, SQL errors, secrets or unrestricted fallback. Provisional statuses: `422` invalid input, `200` with `update_available=false` for no eligible newer release, `401/403` for missing/insufficient restricted-channel credentials. These status/body details are proposals; mandatory `403` for authenticated User/Staff Admin API access is fixed.

### Landing, accessibility and responsive behavior

- **AC-U01 — Visual direction:** The landing has a coherent Dantora-inspired hierarchy: clear Lexora value proposition, prominent hero/primary CTA, supporting product explanation and closing CTA/footer, consistent typography/spacing/colors, and clear navigation. The four project docs contain no Dantora reference, so fidelity approval remains pending the agreed visual reference; do not claim pixel parity. Only claim product features supported by the source docs; identify future capabilities as planned.
- **AC-U02 — Working navigation:** Every visible navigation item/CTA performs its stated action; no placeholder `#`, broken destination, hidden-only action or misleading download. Role-aware entry leads to the appropriate workspace. Loading/error/empty states remain understandable and recoverable.
- **AC-U03 — Keyboard and focus:** All interactive controls operate with keyboard; tab order follows reading order; focus is visible and not obscured by sticky UI. No keyboard trap. Menus/dialogs, if present, expose state, close with Escape and restore focus. Include a usable skip-to-main path for repeated navigation.
- **AC-U04 — Forms and authentication:** Fields have programmatic labels, useful autocomplete and meaningful input types. Password managers and paste work. No cognitive-only barrier without an accessible alternative. Submit errors are announced and associated with fields; multi-error submissions provide a focused, linked summary. Loading prevents accidental duplicate submissions and announces status; success and errors are not communicated by color alone.
- **AC-U05 — Semantics and contrast:** One clear page-level heading with logical structure and landmarks; controls have accessible names and applicable expanded/selected/disabled states. Meaningful images have alternatives; decorative imagery is excluded from the accessibility tree. Target web WCAG 2.2 AA: normal text at least 4.5:1, large text 3:1, meaningful non-text UI/focus indication at least 3:1. Manual review supplements automated scans.
- **AC-U06 — Responsive and zoom:** At 320, 375, 768, 1024 and 1440 CSS-pixel widths, navigation, forms and workspace content remain usable without unintended horizontal page scrolling, overlap or clipped CTAs. Check landscape, 200% text/zoom and 400% zoom/reflow (1280px desktop viewport equivalent to 320 CSS pixels). Target size is at least 24×24 CSS pixels or satisfies applicable spacing exceptions; prefer 44×44 for primary touch controls.
- **AC-U07 — Motion and resilience:** Respect `prefers-reduced-motion`; essential content is not animation-dependent. Any auto-moving content has pause/stop behavior and stops on focus/reduced motion. Slow/error/offline states avoid endless spinners, lost focus or false authenticated/update success. Check every delivered theme; do not assume a second theme exists.

## 4. Test data, requests and evidence conventions

- Use isolated test accounts: Guest (no credential), `U1` (active User), `S1` (active Staff), `A1` (active Admin), disabled identity and unknown-role identity. Never use real customer documents or credentials. Admin creates disposable support resource `T1` and unrelated `T2`.
- Fixed UTC clock `T0`; Staff grant `G1` belongs to S1, allows only `support.task.read` on T1, starts at T0 and expires at T0+15 minutes. Add variants with wrong grantee, no expiry, future activation, expiry and revocation. If retry is granted separately, grant `support.task.retry` explicitly; a read grant must never imply retry.
- Authentication/admin/support routes below are logical aliases, **not established URLs**: `LOGIN`, `SESSION`, `LOGOUT`, `ADMIN_READ`, `ADMIN_WRITE`, `SUPPORT_READ(T1)`, `SUPPORT_RETRY(T1)`. Before execution map each to its actual method/path and identify all Admin endpoints in the implemented route inventory. Run the role denial assertions across that inventory and applicable methods. Missing aliases mean Blocked, not Passed.
- Canonical release request `Q`: `GET /v1/releases/latest?os=windows&arch=x64&channel=stable&current_version=1.2.0`. These parameter names/values are provisional. Seed a disposable repository with published Stable windows/x64 1.9.0 and 1.10.0, compatible Beta 1.11.0-beta.1, Internal 2.0.0-internal.1; mismatched-platform 9.0.0; revoked 1.12.0; draft 1.13.0; future-published 1.14.0. Use `https://downloads.lexora.test/...` as the **test-only configured allowlisted host**, not a claim about the official download service. Isolate each case's catalog and clock.
- Proposed update shape: `update_available`, `version`, `os`, `arch`, `channel`, `download_url`. Proposed no-update: `update_available=false`, no actionable URL. Bind assertions to the agreed schema without weakening content/security rules. Controlled fixtures may use a local HTTPS server; do not contact or download from malicious URL samples.
- **Fixture** means synthetic accounts/catalog/clock/replies. pytest must exercise actual validation, session, authorization and repository-selection code; mocking the very decision being tested is not evidence. **Real** means the running application and its actual server/session/persistence path with disposable data; it does not imply production users or a released installer. Browser routing/API mocks verify presentation only and cannot prove RBAC, revocation or real authentication.
- For each execution retain ID, build/commit, mapped request, environment, fixture seed, clock, expected/actual status and redacted body, result (Pass/Fail/Blocked/Not run), linked issue and appropriate screenshot/trace. Record manual observations and tool/browser versions. Never retain passwords, cookies or bearer tokens in shared artifacts.

## 5. Complete test matrix

### Authentication — AUTH-01 through AUTH-05

| ID | Preconditions | Steps / API request | Expected result | Verification layer | Fixture vs Real note |
|---|---|---|---|---|---|
| AUTH-01 | U1/S1/A1 active; real auth available; no session | For each identity submit LOGIN; call SESSION; open default workspace; reload and open a second tab. | Login/session identify the correct account/role; default routes `/app`, `/staff`, `/admin`; session survives valid reload; no cross-account data or secret exposure. | pytest + Playwright | Synthetic accounts through real auth; mocked login proves UI only. |
| AUTH-02 | Unknown, wrong-password and disabled-account inputs; clean browser | Submit LOGIN for each, plus blank/malformed input; paste credentials and exercise password-manager autocomplete; submit multiple invalid fields. | No authenticated session; consistent non-enumerating credential failure; invalid input handled; labeled/announced retained errors and linked summary; paste/autocomplete allowed. | pytest + Playwright + manual | Synthetic inputs; actual server failures required; manual password-manager/announcement check. |
| AUTH-03 | Issued sessions; controlled expiry; captured revoked/forged credentials | Call SESSION and a protected API with absent, malformed, forged, just-expired and revoked credentials; check just-before/at expiry; reload stale tab; exercise refresh if provided. | `401` for invalid credentials, no protected payload; valid boundary behavior matches lifetime; browser returns to sign-in; refresh cannot revive revoked/hard-expired session. | pytest + Playwright | Controlled clock with real session validation; one running-service expiry smoke required. |
| AUTH-04 | U1 logged in in two tabs; captured pre-logout credential | Invoke LOGOUT; replay captured credential; reload/back in both tabs; invoke logout again. | Server rejects replay with `401`; no protected data on back/reload/second-tab request; logged-out state is clear; repeated logout safe. | pytest + Playwright | Real server revocation required; fixture-only cookie deletion insufficient. |
| AUTH-05 | Session model and HTTPS test host agreed; pre-auth identifier set | Login and compare identifiers; inspect cookie flags or bearer validation/storage; try modified issuer/audience/signature; attempt cross-origin protected read and unsafe request without CSRF protection where cookies apply. | Session rotates; cookie/bearer controls meet AC-A05; invalid tokens and cross-origin attacks denied with no state change or secret exposure. | pytest + Playwright + manual | Real HTTPS/session middleware; synthetic hostile origins/tokens; mark non-applicable model branches with reason. |

### Authorization — RBAC-01 through RBAC-06

| ID | Preconditions | Steps / API request | Expected result | Verification layer | Fixture vs Real note |
|---|---|---|---|---|---|
| RBAC-01 | Guest; protected API inventory mapped | Call protected session/workspace/admin/support APIs without credentials; directly open `/app`, `/staff`, `/admin`; verify public landing and proposed public Stable lookup separately. | Protected APIs `401`, no private payload; browser prompts sign-in; only explicitly public endpoints accessible. Guest gains no implicit role. | pytest + Playwright | Real authorization middleware with absent identity; route mocks cannot establish protection. |
| RBAC-02 | U1 authenticated; Admin inventory and initial state recorded | Call every Admin API with valid U1 session; attempt forged role header/body/local-storage claim; directly enter `/admin` and `/staff`. | **403 for User at Admin APIs**, regardless of UI or forged role; no Admin data/mutation; forbidden workspaces inaccessible. | pytest + Playwright | Synthetic User, actual server permission checks and before/after repository assertions. |
| RBAC-03 | S1 authenticated; first no grants, then valid G1 | Call every Admin API in both states; request PDF content, price/model changes and self-grant; directly enter `/admin`. | **403 for Staff at Admin APIs**, including with G1; default sensitive operations denied; no privilege escalation or side effects. | pytest + Playwright | Actual server with synthetic grants; never mock authorization result. |
| RBAC-04 | S1, G1 and T1/T2; clock controlled | Read T1 during grant; read T2; retry T1 with read-only grant; test wrong grantee/no-expiry/future grants; test start−1 tick/start and expiry−1 tick/expiry/expiry+1 tick; revoke G1 while browser remains open and repeat request. | Only matching grantee/action/resource during valid finite interval allowed; others `403`; expiry at boundary denied; revocation effective on next request without re-login; UI reflects lost access. | pytest + Playwright | Fixture clock/grants through real permission/repository path; live revocation smoke against running API. |
| RBAC-05 | A1 active; disposable Admin record; audit store available | Read Admin data, perform an explicitly allowed reversible change with reason; inspect persistence/audit; repeat as suspended/expired A1; restore fixture. | Allowed active Admin operation succeeds; audit actor/time/reason/before/after correct; disabled/expired identity denied; no secrets in audit. | pytest + Playwright | Real Admin operation and audit persistence with disposable data; no production modification. |
| RBAC-06 | Unknown-role account, unmapped permission/resource, environment variants | Request protected actions with unknown role or absent grant; tamper resource/action/role inputs; switch Demo/Production labels and channel parameters; check unlisted workspace inheritance. | Deny by default; authenticated insufficient permission `403`; no inherited workspace/role/channel privilege; environment switch cannot reveal restricted release metadata or mutate permissions. | pytest + Playwright | Synthetic edge cases through actual server; environment fixtures represent separate configs, not production access. |

### Release lookup — REL-01 through REL-15

| ID | Preconditions | Steps / API request | Expected result | Verification layer | Fixture vs Real note |
|---|---|---|---|---|---|
| REL-01 | Q contract mapped; eligible 1.10.0 published; allowlisted HTTPS URL | Send Q; validate status/body types and selected platform/channel/version/URL. | `200`, update available to 1.10.0 with exact compatible metadata and safe URL; no download/install/write. | pytest | Seeded catalog through real API/repository; repeat happy path against running service. |
| REL-02 | Compatible windows/x64 plus newer other-OS artifact | Send Q; repeat with each agreed supported OS using corresponding fixtures. | Only exact OS returned; newer other-OS artifact never selected. | pytest | Synthetic OS catalog; does not claim installers work on those systems. |
| REL-03 | x64/arm64/x86 records where supported; newer incompatible architecture | Send Q, then change arch to another supported architecture. | Exact architecture only; no fallback across architectures or mislabeled artifact. | pytest | Synthetic artifacts; actual API filters, no binary execution. |
| REL-04 | Stable/Beta/Internal catalog; Beta/Internal versions newer; prerelease mislabeled Stable | Request Stable as Guest/U1/S1/A1 and with Demo/Production configs; warm restricted cache first if present. | Stable **NEVER** returns Beta/Internal or prerelease, metadata or URL; same isolation for every identity/config/cache path. | pytest | Fixture catalog/entitlements with real filter/auth/cache path; running-service negative smoke. |
| REL-05 | Beta entitlement granted to one identity; denied to another; Internal newest | Request Beta anonymously, without entitlement and with entitlement; tamper channel; request Internal as Guest/U1/S1/A1 without explicit Internal grant, then with an explicitly entitled identity. | Proposed exact-channel policy: authorized Beta sees Beta only, never Internal; unauthorized restricted requests `401/403`; Internal requires explicit entitlement and does not leak on denial. | pytest | Synthetic entitlements through real server; adjust only approved Beta fallback/status contract, never mandatory exclusions. |
| REL-06 | Newer revoked, unpublished, draft and future-published records plus eligible 1.10.0 | Send Q; make previously returned record revoked, then unpublished, and repeat immediately through same cache/session. | Ineligible candidates excluded before selection; choose remaining eligible newer release or no update; no stale revoked/unpublished URL. | pytest | Actual repository state transitions and cache invalidation with fixtures; no production publishing. |
| REL-07 | Published 1.9.0 and 1.10.0 with reversed publication dates/insertion order | Send Q with current 1.8.0; reverse insertion order and repeat. | **1.10.0 > 1.9.0**; 1.10.0 wins independently of lexical order, dates or insertion order. | pytest | Real SemVer selector/API over controlled records. |
| REL-08 | Beta candidates 1.11.0-beta.2 and beta.10; final-version comparator fixture; build metadata variants | Request entitled Beta with current beta.1; separately exercise shared comparator for final vs prerelease and build-only differences; repeat equal-precedence records. | beta.10 exceeds beta.2; final exceeds prerelease; build metadata adds no precedence; documented deterministic tie behavior; Stable isolation still holds. | pytest | Real comparator and API with synthetic versions; tie policy must be agreed. |
| REL-09 | Latest eligible Stable 1.10.0; installed equal or greater | Send Q with current 1.10.0, 1.10.0+client.1, 1.11.0 and 2.0.0-beta.1. | No update or actionable downgrade URL for equal/ahead/build-only cases; no downgrade suggested, including prerelease client ahead of Stable. | pytest | Controlled versions through actual API. |
| REL-10 | Empty catalog; alternatively all records wrong platform/revoked/draft | Send Q for each catalog and a valid unsupported platform combination. | Documented no-update/empty result; proposed `200`, false state and no actionable URL; no incompatible fallback, metadata leak or `500`. | pytest | Fixture repositories with real filtering; empty state also consumed by UI-12. |
| REL-11 | Valid baseline Q; parameter contract agreed | Omit each required key; submit empty/invalid version, unknown channel, invalid OS/arch, duplicate conflicting keys, overlong/injection-like values. | Documented validation handling (proposed `422`); no `500`, query execution, unrestricted channel fallback or unsafe result; optional defaults only when explicitly agreed. | pytest | Synthetic hostile input to real request validation/repository path; no destructive payloads. |
| REL-12 | Candidate URLs: configured HTTPS host plus unsafe scheme/host variants | Query with isolated catalog for HTTP, javascript/file/data, lookalike/suffix domain, userinfo, encoded host, loopback/IP, missing host, unapproved port; test casing normalization and redirect handling if supported. | Only parsed, allowlisted HTTPS URLs eligible; unsafe URLs absent everywhere; safe fallback or no update; redirect targets validated or redirects disallowed. | pytest | Synthetic URLs; actual validator/API; no requests to malicious destinations, controlled HTTPS redirect stub only if needed. |
| REL-13 | Repository snapshots/counters; Q repeatable | GET Q repeatedly; compare catalog/audit/download counters; attempt POST/PUT/PATCH/DELETE on lookup path. | GET side-effect-free/idempotent and deterministic; unsupported methods rejected, normally `405`; no release mutation, artifact download or installer launch. | pytest | Actual route/repository with disposable fixtures; distinguish ordinary access logs from business writes. |
| REL-14 | Malformed stored SemVer/URL/metadata plus one valid release; repository fault simulation | Send Q with bad candidate; then remove valid candidates; simulate repository failure. | Bad records fail closed without unsafe update; valid candidate selected if available; otherwise documented empty/error; service fault gives controlled error without secrets or false success. | pytest | Fixture fault injection at repository boundary; selection/schema validation remain real; `5xx` acceptable for controlled service failure, not malformed user input. |
| REL-15 | Running API; cache enabled if shipped; separate users/entitlements and platform/channel/current-version tuples | Warm Internal/Beta, then Guest Stable; alternate OS/arch/current version and entitled/unentitled principals; revoke entitlement and repeat; run selected REL-01/04/06/09/12 requests without browser mocks. | No cross-request leakage or stale entitlement; correct tuple-specific outcomes; cache headers/keys enforce isolation or disable shared caching; running results match fixture assertions. | pytest + manual | Running service with seeded catalog; captures real routing/session/repository/cache wiring. If no cache exists, verify response cache policy and record branch N/A. |

### UI — UI-01 through UI-12

| ID | Preconditions | Steps / API request | Expected result | Verification layer | Fixture vs Real note |
|---|---|---|---|---|---|
| UI-01 | Landing at `/`; agreed visual reference when available | Review hero/value proposition, primary CTA, explanation sections, typography/spacing/colors and footer; compare copy with source docs; capture desktop/mobile screenshots. | Coherent Dantora-inspired direction and clear Lexora identity; no unsupported shipped-feature claims; reference fidelity marked Blocked pending reference if unavailable. | Playwright + manual | Real rendered page; content fixture allowed; inspiration review is human, not a screenshot-only assertion. |
| UI-02 | U1; real login and server | Sign in; inspect `/app`; reload; follow session controls; directly enter `/admin` and `/staff`; inspect associated API responses. | User identity/navigation visible; normal workspace works; forbidden routes expose no private content and Admin APIs return **403**. | Playwright | Real auth/API mandatory for security claims; mocked route guards are presentation evidence only. |
| UI-03 | S1 with no grant then G1; real server | Open `/staff`; inspect support scope/empty state; grant, expire and revoke while open; navigate directly to `/admin`. | Staff shell distinct; only scoped work shown; expiry/revocation communicated; subsequent denied APIs expose no protected content; Admin API **403**. | Playwright | Real grant lifecycle; synthetic support tickets, no real PDF content. |
| UI-04 | A1 plus Guest; real server | Login A1 and open `/admin`; reload; logout; use back button; visit each workspace as Guest; repeat with stale session. | Admin shell available only to authorized active identity; session controls work; Guest/stale state goes to sign-in with no protected content or flash of privileged data. | Playwright | Real sessions; no mocked Admin success accepted as RBAC evidence. |
| UI-05 | Landing, sign-in and each workspace; keyboard only | Use Tab/Shift+Tab, Enter/Space and skip link; operate menus/dialogs if shipped; Escape to close; inspect focus near sticky header and on return. | Every control keyboard-operable; visible unobscured focus, logical order, no trap; native semantics and focus restoration; no hover-only actions. | Playwright + manual | Real DOM; synthetic role data permitted; manual keyboard traversal required. |
| UI-06 | Delivered pages/themes; accessibility tooling available | Inspect headings/landmarks, control names/states and image alternatives; run automated accessibility scan if available; measure text/non-text contrast in normal/focus/error states. | AC-U05 semantics and contrast thresholds met; decorative assets ignored; failures reviewed manually; automated pass alone insufficient. | Playwright + manual | Real rendered styles/accessibility tree; no blanket claim of WCAG conformance from a scan. |
| UI-07 | All pages; viewports 320/375/768/1024/1440; landscape | Resize across widths; operate navigation/forms/workspaces; use 200% text/zoom and 400% reflow; measure target sizes/spacing. | No unintended horizontal page overflow, overlap, clipped CTA or lost action; usable mobile navigation; target/reflow criteria AC-U06 met. | Playwright + manual | Real responsive CSS; fixtures populate long labels/data; browser zoom verified manually. |
| UI-08 | Sign-in; keyboard, password manager and screen reader | Check labels/autocomplete; paste password; submit blank/multiple errors and wrong credentials; retry success with slow response; observe announcements and focus. | Accessible authentication per AC-U04; no blocked paste/cognitive-only barrier; clear linked errors and focused summary; duplicate-submit protection and announced status. | Playwright + manual | Fixture responses may isolate UI states; at least one real auth failure/success; real password-manager and screen-reader review. |
| UI-09 | All pages; reduced-motion and default settings | Enable reduced motion; navigate/scroll/open controls; inspect any auto-moving content and pause/focus behavior. | Content/actions remain available; nonessential motion suppressed; auto-moving content pausable and stops on focus/reduced motion; no motion-dependent instruction. | Playwright + manual | Real CSS/JS media preference handling; record absent carousel/animation branches as N/A. |
| UI-10 | Supported browser baseline Edge; screen reader; each role shell | Read landing/sign-in and workspace landmarks/headings; navigate controls/forms; trigger status, error and permission-expiry states. | Names, roles, states, errors and status changes announced sensibly; order matches page; icons do not duplicate labels; focus remains recoverable. | manual + Playwright | Real accessibility tree and screen reader; record reader/browser versions; automation only supports this review. |
| UI-11 | Navigation/CTA inventory; intercepted network for state variants | Activate every visible link/button including mobile menu, sign-in/out and closing CTA; inject slow/error/offline states and retry; repeat critical navigation without mocks. | Destinations/actions match labels; no placeholders/broken controls/endless loading; status/error/empty states actionable; no false login or success. | Playwright + manual | Controlled network fixtures for presentation; running-service navigation smoke separately required. |
| UI-12 | Any delivered landing download/release UI; safe/unsafe/no-update/error fixtures | Follow download CTA; if U02-connected, supply update/no-update/error/revoked/unsafe-URL responses; inspect link target without downloading; otherwise validate official configured download destination. | CTA uses only validated official HTTPS allowlisted destination; no Beta/Internal leakage, downgrade offer or revoked URL; useful empty/error state; never auto-installs. Missing optional U02 UI recorded N/A, API tests still required. | Playwright + manual | Mocked responses test UI handling only; verify one running API path if integrated. Installer/download execution is outside Day 02. |

## 6. Execution order, release gate and outstanding decisions

1. Resolve route/session/U02 contract mappings and provision disposable data. Establish the actual implemented Admin endpoint inventory; record all unavailable dependencies as Blocked.
2. Run pytest for authentication, server RBAC and U02 selection/validation with controlled repositories and clocks. Execute mandatory negative tests before relying on successful UI journeys.
3. Run Playwright against the running application for login, three workspace guards and landing navigation/responsive behavior. Use separate browser contexts per identity; do not reuse a privileged context for a Guest case.
4. Complete manual keyboard, screen-reader, password-manager, contrast, zoom and visual-reference reviews. Capture real-service smoke evidence separately from mocked presentation checks.

**Exit gate:** All 38 required IDs have an explicit result and evidence. Any failed or blocked mandatory security rule prevents Day 02 acceptance: User/Admin `403`, Staff/Admin `403`, scoped/time-limited/revocable grants, deny-by-default, Stable isolation, exclusion of revoked/unpublished records, numeric SemVer precedence, no downgrade, and safe HTTPS allowlisted URLs. Authentication/session lifecycle, three workspaces, U02 contract and critical accessibility journeys must pass; no unresolved critical/high defects. A case containing several variants passes only when every applicable variant passes. Proposed contract mismatches must be resolved, not counted as success. Optional UI branches may be N/A with evidence and a reason; the containing required ID still needs its remaining checks. Future installer/desktop-integration milestones cannot substitute for Day 02 API evidence.

| Decision requiring implementation/product alignment | Safe planning position until resolved | Affected coverage |
|---|---|---|
| Actual auth/session/admin/support endpoints, session model and lifetimes | Use logical aliases; require server invalidation and every-request authorization | AUTH-01–05; RBAC-01–06; UI-02–04 |
| Staff grant schema, expiry precision and revocation latency | Finite half-open interval; deny missing/expired/revoked grant on next request | RBAC-03–04; UI-03 |
| Exact U02 keys, supported OS/arch, schema, validation/no-update statuses | Explicit proposed contract above; fail closed on unknown input | REL-01–15; UI-12 |
| Public Stable and Beta/Internal entitlement policy; Beta fallback | Public Stable; restricted channels require explicit entitlement; exact-channel selection | REL-04–05, REL-15 |
| Allowlist, approved ports, redirect policy and official download destination | Test-only host configured in fixtures; no production hostname invented; deny unsafe targets | REL-12; UI-12 |
| Equal-precedence tie policy and cache behavior | Deterministic documented winner; no shared restricted cache leakage | REL-08, REL-15 |
| Dantora reference, delivered themes and supported browser matrix | Review observable hierarchy now; no visual-fidelity sign-off without reference; Edge baseline from project docs | UI-01, UI-06–10 |

Document preparation and skill verification are complete. Test execution remains **Not run** until implementation and environment evidence are collected.

## 7. Phase 4A automated execution — 19/12/2026

**Final result: 65 passed, 0 failed, 0 skipped, 0 setup errors**, in 43.10 seconds. Ruff: **All checks passed** on all three QA test files. These results supersede the earlier Not run status for the automated Phase 4A scope only. Production files were not edited by Agent 2.

### Authoritative contract updates from Neon

The resumed Phase 4A instruction locks the following contracts and overrides earlier proposals in this plan:

- Ahead-of-server status is `ahead_of_latest`, with `download_url=null`; no downgrade is suggested.
- U02 accepts strict `MAJOR.MINOR.PATCH[-prerelease]`. Build metadata such as `1.3.0+build` is intentionally rejected with HTTP `400 invalid_version`. Earlier generic SemVer build-metadata expectations do not apply to this Day 02 contract.
- **Provisional Day 02 U02 scope:** Stable, Beta and Internal use exact-channel selection with zero cross-channel fallback. Read-only Internal lookup is public in Day 02; signed internal-device-token gating is deferred to a later release-publishing sprint. Earlier proposed Beta/Internal entitlement checks are deferred, not failed. Stable still NEVER receives Beta/Internal or a mislabeled prerelease, and Beta NEVER receives Internal.
- Staff with zero active grants receives HTTP `403 staff_scope_denied` from `/api/staff/workspace`; the UI renders “Quyền vận hành bị từ chối”. Empty success payloads are not required.
- Revoked `1.3.1` is never an upgrade target. A client already on `1.3.1`, with latest eligible Stable `1.3.0`, receives `ahead_of_latest` and no download URL; no special revoked-current status is required.
- Backend policy permits Admin reads of both User and Staff workspace APIs. Frontend `/app` remains User-only; `/staff` permits Staff/Admin; `/admin` permits Admin only.

Phase 4A explicitly reallocates the AUTH/RBAC/REL/UI ID meanings compared with the original planning matrix. The test names and coverage descriptions below follow the latest Phase 4A request, while sections 1–6 retain the historical planning baseline. This is a contract/coverage mapping update, not a weakening of failed assertions.

### Files and verification boundaries

| QA file | Passed | Failed | Skipped | Evidence boundary |
|---|---:|---:|---:|---|
| `tests/test_web_auth_rbac.py` | 18 | 0 | 0 | Actual `TestClient(create_web_app(settings))`, isolated per-test temporary SQLite DB, real seeded identities, OIDC dev flow/session/CSRF/RBAC/audit code. Token corruption is injected only to exercise actual token verification and callback rejection. |
| `tests/test_releases_u02.py` | 28 | 0 | 0 | Actual HTTP route, validation, SQLite repository, SemVer and selection code. Synthetic catalog records; only the database-outage variant injects a repository exception to test HTTP 503 handling. No artifacts downloaded. |
| `tests/test_web_e2e_day02.py` | 19 | 0 | 0 | Live `http://127.0.0.1:3000`, Playwright Chromium engine using installed Chrome 159.0.8154.110, separate browser context per case. Real dev authentication, workspace APIs and U02. Only UI-07's error variant intercepts `/api/user/workspace` with a controlled HTTP 503; its empty-search variant is live. |

Local Dev IdP is an actual local implementation of the authorization-code/PKCE/session flow, not evidence of integration with an external production identity provider. Demo documents/tickets/releases are fixtures; these results do not establish production publishing, installer execution, PDF isolation or real AI behavior.

### Exact per-ID counts

Counts below include parametrized instances. An unparametrized test may assert multiple HTTP scenarios internally; those are not counted as separate pytest items. All rows have zero failures and zero skips.

| ID | Passed | Failed | Skipped | Executed coverage |
|---|---:|---:|---:|---|
| AUTH-01 | 1 | 0 | 0 | Guest protected API denials, including alert acknowledgement |
| AUTH-02 | 3 | 0 | 0 | User/Staff/Admin OIDC dev login, S256 challenge, cookie rotation, server session, CSRF and role home |
| AUTH-03 | 6 | 0 | 0 | Five ID-token faults through verifier and callback; invalid state, state/code replay, unknown email, IdP error and unsafe production configuration |
| AUTH-04 | 1 | 0 | 0 | SQLite-expired session rejected across protected API inventory |
| AUTH-05 | 1 | 0 | 0 | Missing/wrong/cross-site CSRF, logout revocation/cookie clearing/replay, permission-version invalidation |
| RBAC-01 | 1 | 0 | 0 | User denied all Admin GET APIs and grant-revoke POST, audit denies, Staff workspace denial |
| RBAC-02 | 1 | 0 | 0 | Staff denied all Admin GET APIs and grant-revoke POST, audit denies |
| RBAC-03 | 1 | 0 | 0 | Admin structured responses and policy-based workspace reads |
| RBAC-04 | 1 | 0 | 0 | User HTTP 403 and actual frontend Admin guard/forbidden source contract |
| RBAC-05 | 1 | 0 | 0 | Spoofed role headers, query and cookie ignored |
| RBAC-06 | 1 | 0 | 0 | Exact assigned ticket scope, metadata-only rows, acknowledgement, immediate grant revocation and expired Staff denial |
| REL-01 | 1 | 0 | 0 | Seeded Stable 1.3.0 update and required metadata |
| REL-02 | 1 | 0 | 0 | Equal version up-to-date without download |
| REL-03 | 1 | 0 | 0 | Ahead version, canonical status and no downgrade URL |
| REL-04 | 1 | 0 | 0 | Stable/Beta isolation and mislabeled Stable prerelease excluded |
| REL-05 | 1 | 0 | 0 | Internal isolation from Stable/Beta and empty-channel zero fallback |
| REL-06 | 1 | 0 | 0 | Unsupported valid OS empty result and invalid OS HTTP 400 |
| REL-07 | 1 | 0 | 0 | Unsupported valid architecture empty result and invalid architecture HTTP 400 |
| REL-08 | 1 | 0 | 0 | Revoked target excluded, revoked-current no downgrade, published record with revocation marker excluded |
| REL-09 | 1 | 0 | 0 | Draft, future publication and previously published-to-draft exclusion |
| REL-10 | 1 | 0 | 0 | Numeric 1.10.0 > 1.9.0; latest-equal result |
| REL-11 | 6 | 0 | 0 | Empty/malformed/noncanonical versions, including intentional build-metadata rejection |
| REL-12 | 4 | 0 | 0 | Invalid channels under both Demo and Production service modes; Stable selection remains independent |
| REL-13 | 6 | 0 | 0 | HTTP, hostile host, script scheme, suffix-domain trick, userinfo and unapproved port excluded |
| REL-14 | 1 | 0 | 0 | Linux/arm64 no-compatible-release result |
| REL-15 | 1 | 0 | 0 | Highest eligible version, anonymous metadata-only request, no catalog mutation, unsupported methods and controlled DB outage HTTP 503 |
| UI-01 | 1 | 0 | 0 | Desktop hero, initialized canvas, 13 interactive science tabs, sections/CTAs/footer and zero console/page errors |
| UI-02 | 2 | 0 | 0 | Mobile navigation and overflow at 390×844 and 375×812 |
| UI-03 | 1 | 0 | 0 | CTA, real Local Dev IdP login, User workspace, logout and protected-route return to login |
| UI-04 | 1 | 0 | 0 | Library/P0 labels/model selector; real U02 HTTP response and Stable 1.3.0 download link |
| UI-05 | 1 | 0 | 0 | Admin overview and Users/Staff grants/Releases/Audit tables |
| UI-06 | 2 | 0 | 0 | Active Staff exact tickets and acknowledgement; expired Staff denied UI, no tables, API ack 403 |
| UI-07 | 1 | 0 | 0 | Live no-match EmptyState and injected service-error presentation |
| UI-08 | 1 | 0 | 0 | Keyboard skip link visible/focused/operable and subsequent control reachability |
| UI-09 | 1 | 0 | 0 | Reduced-motion canvas pixels and selected emblem unchanged across six seconds; zero console/page errors |
| UI-10 | 5 | 0 | 0 | No horizontal landing overflow at 320/375/768/1024/1440 pixels |
| UI-11 | 1 | 0 | 0 | Vietnamese headline/diacritics and no known mojibake markers in visible landing text |
| UI-12 | 2 | 0 | 0 | User and Staff direct Admin navigation → forbidden, no tables, real Admin API 403 |
| **Total** | **65** | **0** | **0** | **All 38 required IDs represented** |

### Reproduction commands and execution notes

The initially requested command encountered an existing Windows ACL problem at the default pytest temp directory, plus a missing bundled Playwright browser. The completed run used a new workspace-local pytest base directory and disabled the inaccessible pytest cache. Test assertions were not changed for these tooling issues. The E2E fixture prefers bundled Chromium when available; otherwise it uses installed Chromium-based Chrome. `LEXORA_E2E_BROWSER_CHANNEL` can explicitly select a Playwright browser channel.

```powershell
$env:PYTEST_ADDOPTS = '--basetemp=tmp/qa-day02-run-a4 -p no:cacheprovider'
$env:TEMP = Join-Path $PWD 'tmp'
$env:TMP = $env:TEMP
.\.runtime\Scripts\python.exe -m pytest tests/test_web_auth_rbac.py tests/test_releases_u02.py tests/test_web_e2e_day02.py -v --tb=short
.\.venv\Scripts\ruff.exe check tests/test_web_auth_rbac.py tests/test_releases_u02.py tests/test_web_e2e_day02.py
```

Use a fresh workspace-local `--basetemp` on subsequent runs. Runtime SQLite/temp/cache files are execution artifacts, not production source changes. Maximum Python line lengths: 110/117/104 characters for auth/release/E2E files respectively; all source is UTF-8.

Separate reachability-guard self-check: set `LEXORA_E2E_BASE_URL=http://127.0.0.1:1` and run `test_UI_01_landing`; observed **1 skipped** with the expected unreachable-frontend reason. This deliberate self-check is separate from the final live suite's **0 skipped**. A reachable frontend returning an HTTP error fails, and missing browser/runtime dependencies error instead of being disguised as skips.

One environment warning remains: Starlette deprecates the installed httpx TestClient integration. No dependencies were changed.

### Defect log and limits

**No confirmed production defect remains from this automated run under Neon's clarified contracts.** The earlier status/build-format/Internal-gating/expired-Staff observations are resolved by the explicit contract decisions above, not by silent assertion relaxation. During execution, the live Hero source changed from the earlier 12-field graphic to the new 13-emblem canvas. QA re-read the current component and tested its actual tab controls and static reduced-motion rendering. The earlier exact label-text locator for the model select was corrected to its actual accessible combobox role/name. Earlier setup errors and these test-to-current-markup mismatches are not counted as production defects.

Observed Hero source SHA-256 after the final run: `2CA4E0E8024D526A8CCC61A14031CA49975ADB09E60EE6E46E899ED2243D16E0`. The live shared workspace was not frozen to a commit, so results describe the observed running build rather than an immutable release artifact.

`Lexora-VSF-Engineering-Report.pdf` was not found in the accessible repository; this run validates the supplied Phase 4A requirements and project plan, without claiming comparison against that missing report. Full screen-reader review, contrast measurement, 200%/400% zoom, all workspace responsive layouts and Dantora visual-fidelity approval remain outside this automated execution evidence. Passing these 65 items alone is not a blanket WCAG conformance claim or completion of every original manual acceptance check.
