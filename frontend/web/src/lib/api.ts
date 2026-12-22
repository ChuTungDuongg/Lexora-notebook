import { notifyWorkspaceChanged } from "./workspace-events";
/* Typed API client for Lexora Web with automatic CSRF handling, AbortSignal, and structured errors. */

export interface AuthUser {
  id: string;
  email: string;
  display_name: string;
  role: "user" | "staff" | "admin";
  status: "active" | "suspended" | "disabled";
  plan_code: "free" | "plus" | "pro" | "ultra";
}

export interface StaffScopeGrant {
  id: string;
  scope: string;
  ticket_ids: string[];
  expires_at: number;
}

export interface AuthMeResponse {
  authenticated: boolean;
  auth_mode: "oidc" | "dev_idp";
  service_mode: "demo" | "production";
  user: AuthUser;
  workspace_home: string;
  active_scopes: StaffScopeGrant[];
  csrf_token: string;
  session: {
    created_at: number;
    expires_at: number;
  };
}

export interface DevAccountOption {
  email: string;
  display_name: string;
  role: "user" | "staff" | "admin";
  note: string;
}

export interface AuthProvidersResponse {
  auth_mode: "oidc" | "dev_idp";
  env: string;
  oidc_configured: boolean;
  dev_idp_enabled: boolean;
  dev_accounts: DevAccountOption[];
}

export interface ReleaseLookupResponse {
  status:
    | "update_available"
    | "up_to_date"
    | "ahead_of_latest"
    | "no_compatible_release"
    | "service_unavailable";
  current_version: string;
  latest_version: string | null;
  minimum_supported_version: string | null;
  is_current_supported: boolean | null;
  channel: string;
  os: string;
  arch: string;
  update_policy: "optional" | "recommended" | "required" | null;
  release_notes: string | null;
  download_url: string | null;
  published_at: string | null;
  checked_at: string;
  message: string;
}

/* Day 03 Library & Ownership API Contracts */

export interface NotebookItem {
  id: string;
  title: string;
  description: string;
  status: "active" | "archived";
  document_count: number;
  total_file_size: number;
  created_at: number;
  updated_at: number;
  access_role?: "owner" | "shared";
}

export interface NotebookListResponse {
  notebooks: NotebookItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface DocumentItem {
  id: string;
  notebook_id: string;
  title: string;
  original_filename: string;
  category: string;
  status: "pending" | "processing" | "ready" | "failed" | "archived";
  pages?: number;
  page_count?: number;
  file_size?: number;
  latest_version_id?: string | null;
  latest_version_number?: number | null;
  version_count?: number;
  job_id?: string | null;
  progress_status?: string | null;
  progress_percent?: number | null;
  pages_processed?: number | null;
  created_at?: number;
  updated_at?: number;
  is_sample_data?: boolean;
}

export interface DocumentListResponse {
  notebook?: NotebookItem;
  documents: DocumentItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface DocumentVersionItem {
  id: string;
  document_id: string;
  version_number: number;
  content_hash: string;
  page_count: number;
  file_size: number;
  status: "pending" | "processing" | "ready" | "failed";
  created_at: number;
}

export interface ProcessingProgressItem {
  id: string;
  document_version_id: string;
  job_id?: string | null;
  stage: string;
  status: "queued" | "running" | "retry_wait" | "completed" | "failed";
  progress: number;
  pages_processed: number;
  total_pages: number;
  retryable?: boolean;
  error_code?: string | null;
  error_message?: string | null;
  updated_at: number;
}

export interface CitationItem {
  id: string;
  document_id?: string;
  notebook_id?: string;
  document_version_id: string;
  version_number?: number;
  page_number: number;
  excerpt: string;
  source_reference: string;
  bbox?: Record<string, unknown>;
  created_at: number;
}

export interface DocumentDetailResponse {
  document: DocumentItem;
  notebook: NotebookItem | null;
  versions: DocumentVersionItem[];
  latest_version: DocumentVersionItem | null;
  latest_ready_version?: DocumentVersionItem | null;
  latest_progress: ProcessingProgressItem | null;
  citations: CitationItem[];
}

/* Day 04 Reliable PDF Ingestion API Contracts */

export interface UploadDocumentResponse {
  operation_id: string;
  document_id: string;
  version_id: string;
  job_id: string;
  notebook_id: string;
  title: string;
  original_filename: string;
  status: "queued" | "running" | "retry_wait" | "completed" | "failed";
  stage: string;
  page_count: number;
  pages_processed: number;
  file_size: number;
  progress: number;
  reused: boolean;
}

export interface IngestionJobItem {
  job_id: string;
  version_id: string;
  document_id: string;
  notebook_id: string;
  status: "queued" | "running" | "retry_wait" | "completed" | "failed";
  stage: string;
  pages_processed: number;
  total_pages: number;
  progress: number;
  attempts: number;
  max_attempts: number;
  retryable: boolean;
  error_code: string | null;
  error_message: string | null;
  updated_at: number;
}

export interface ExtractedBlockItem {
  id: string;
  block_index: number;
  text: string;
  bbox: number[];
  normalized_bbox: number[];
  block_type: string;
  font_size: number;
}

export interface ExtractedPageItem {
  id: string;
  page_number: number;
  width: number;
  height: number;
  rotation: number;
  extraction_status: "extracted" | "empty" | "needs_ocr" | "failed";
  block_count: number;
  extracted_at: number;
  blocks: ExtractedBlockItem[];
}

export interface VersionPagesResponse {
  document_version_id: string;
  page_count: number;
  pages: ExtractedPageItem[];
}

export interface UploadUsageSummary {
  billing_period: string;
  plan_code: string;
  used_uploads: number;
  upload_limit: number | null;
  remaining_uploads: number | null;
  token_allowance_available: boolean;
  token_allowance_is_sample_data: boolean;
}

export interface UserWorkspaceResponse {
  user: AuthUser;
  plan: {
    code: string;
    name: string;
    tokens: number;
    pro_tokens: number;
    ultra_tokens: number;
    used_tokens: number;
    held_tokens?: number;
    available_tokens?: number;
    subsidized_tokens?: number;
    billing_period?: string;
    is_sample_data: boolean;
  };
  models: { name: string; model: string; enabled: boolean }[];
  notebooks?: NotebookItem[];
  documents: DocumentItem[];
  desktop_release: ReleaseLookupResponse;
}

/* Day 05 AI Gateway (Simulated) & Token Ledger API Contracts */

export interface QuotaBucketSummary {
  granted: number;
  used: number;
  held: number;
  available: number;
}

export interface TokenBucketSummary {
  user_id: string;
  billing_period: string;
  bucket: "total" | "pro" | "ultra";
  granted_tokens: number;
  settled_tokens: number;
  held_tokens: number;
  subsidized_tokens: number;
  updated_at: number;
}

export interface UserQuotaServiceRow {
  service: string;
  operation_count?: number;
  call_count?: number;
  page_count?: number;
  region_count?: number;
  cache_hits?: number;
  provider_tokens?: number;
  provider_input_tokens?: number;
  provider_output_tokens?: number;
  user_charged_tokens?: number;
  plan_charged_tokens?: number;
  subsidized_tokens?: number;
  held_tokens?: number;
  estimated_cost?: number | null;
  pricing_status?: string | null;
}

export interface UserQuotaResponse {
  user_id: string;
  billing_period: string;
  reset_at: number;
  plan_code: "free" | "plus" | "pro" | "ultra";
  plan_active: boolean;
  total: QuotaBucketSummary;
  pro: QuotaBucketSummary;
  ultra: QuotaBucketSummary;
  lexora_subsidized: number;
  buckets: {
    total: TokenBucketSummary;
    pro: TokenBucketSummary;
    ultra: TokenBucketSummary;
  };
  plan_tokens: number;
  settled_tokens: number;
  used_tokens: number;
  held_tokens: number;
  subsidized_tokens: number;
  available_tokens: number;
  upload_usage: {
    used_uploads: number;
    upload_limit: number | null;
    remaining_uploads: number | null;
  };
  can_upload_new_pdf: boolean;
  can_use_ai: boolean;
  can_read_existing_pdfs: boolean;
  status_summary_vi: string;
  is_sample_data: boolean;
  service_breakdown?: UserQuotaServiceRow[];
}

export interface AiAttemptItem {
  id: string;
  operation_id: string;
  attempt_number: number;
  status: "dispatched" | "unknown" | "settled" | "failed" | "cancelled";
  max_cumulative_tokens: number;
  verified_tokens: number;
  error_code: string | null;
  dispatched_at: number;
  finished_at: number | null;
}

export interface AiOperationItem {
  id: string;
  idempotency_key: string;
  operation_type:
    | "qa"
    | "translate"
    | "vision_ocr"
    | "table_extraction"
    | "figure_understanding"
    | string;
  billing_period: string;
  plan_code: string;
  model_id: string;
  model_label?: string;
  sub_bucket: "pro" | "ultra" | null;
  document_id: string;
  document_version_id: string;
  scope: string;
  client_source: "web" | "desktop_sim";
  status: "held" | "dispatched" | "unknown" | "settled" | "released";
  termination_reason: string | null;
  estimated_tokens: number;
  held_total_tokens: number;
  held_sub_tokens: number;
  actual_tokens: number;
  provider_tokens?: number;
  plan_charged_tokens: number;
  subsidized_tokens: number;
  released_tokens: number;
  estimated_cost?: number | null;
  pricing_status?: string | null;
  subsidy_eligible: boolean;
  result_text: string | null;
  error_code: string | null;
  error_message: string | null;
  cancel_requested_at: number | null;
  created_at: number;
  updated_at: number;
  reused?: boolean;
  is_simulated?: boolean;
  attempts: AiAttemptItem[];
}

export interface UserUsageHistoryResponse {
  billing_period: string | null;
  operations: AiOperationItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface UserDailyUsagePoint {
  date: string;
  tokens: number;
}

export interface UserDailyUsageResponse {
  timezone: string;
  days: UserDailyUsagePoint[];
}

export interface CreateAiOperationPayload {
  operation_type: "qa" | "translate";
  model: string;
  document_version_id: string;
  prompt?: string;
  scope?: string;
  client_source?: "web" | "desktop_sim";
}

export interface ResourceGrantItem {
  id: string;
  resource_type: "notebook" | "document" | "document_version";
  resource_id: string;
  owner_id: string;
  grantee_user_id: string;
  permission: string;
  expires_at: number | null;
  revoked_at: number | null;
  created_at: number;
  status: "active" | "expired" | "revoked";
}

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function readCsrfCookie(): string {
  if (typeof document === "undefined") {
    return "";
  }
  const match = document.cookie
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith("lexora_csrf="));
  return match ? decodeURIComponent(match.slice("lexora_csrf=".length)) : "";
}

async function parseErrorResponse(response: Response): Promise<ApiError> {
  let code = "request_failed";
  let message = `Yêu cầu thất bại (${response.status}).`;
  try {
    const payload = await response.json();
    if (payload?.detail && typeof payload.detail === "object") {
      code = payload.detail.code ?? code;
      message = payload.detail.message ?? message;
    } else if (typeof payload?.detail === "string") {
      message = payload.detail;
    } else if (payload?.code || payload?.message) {
      code = payload.code ?? code;
      message = payload.message ?? message;
    }
  } catch {
    // Fall back to status-based default message.
  }
  return new ApiError(response.status, code, message);
}

export async function apiFetch<T>(
  path: string,
  options: RequestInit & {
    csrfToken?: string;
    skipWorkspaceNotify?: boolean;
  } = {},
): Promise<T> {
  const { csrfToken, skipWorkspaceNotify, ...fetchOptions } = options;
  const method = (fetchOptions.method ?? "GET").toUpperCase();
  const headers = new Headers(fetchOptions.headers);
  if (!headers.has("Accept")) {
    headers.set("Accept", "application/json");
  }
  const isFormData =
    typeof FormData !== "undefined" && fetchOptions.body instanceof FormData;
  if (fetchOptions.body && !isFormData && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(method)) {
    const csrf = csrfToken || readCsrfCookie();
    if (csrf) {
      headers.set("X-CSRF-Token", csrf);
    }
  }

  const response = await fetch(path, {
    ...fetchOptions,
    method,
    headers,
    credentials: "include",
    cache: "no-store",
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const data = (await response.json()) as T;
  if (!skipWorkspaceNotify && !["GET", "HEAD", "OPTIONS"].includes(method)) {
    notifyWorkspaceChanged();
  }
  return data;
}

export async function fetchMe(): Promise<AuthMeResponse> {
  return apiFetch<AuthMeResponse>("/api/auth/me");
}

export async function fetchAuthProviders(): Promise<AuthProvidersResponse> {
  return apiFetch<AuthProvidersResponse>("/api/auth/providers");
}

export async function logoutSession(csrfToken?: string): Promise<void> {
  await apiFetch<{ ok: boolean }>("/api/auth/logout", {
    method: "POST",
    csrfToken,
  });
}

export async function lookupLatestRelease(params: {
  os: string;
  arch: string;
  channel: string;
  current_version: string;
}): Promise<ReleaseLookupResponse> {
  const qs = new URLSearchParams(params).toString();
  return apiFetch<ReleaseLookupResponse>(`/v1/releases/latest?${qs}`);
}

export async function fetchNotebooks(
  params: { q?: string; sort?: string; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<NotebookListResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.sort) sp.set("sort", params.sort);
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  if (params.offset !== undefined) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch<NotebookListResponse>(`/api/notebooks${qs ? `?${qs}` : ""}`, {
    signal,
  });
}

export async function createNotebook(
  payload: { title: string; description?: string },
  csrfToken?: string,
): Promise<NotebookItem> {
  return apiFetch<NotebookItem>("/api/notebooks", {
    method: "POST",
    body: JSON.stringify(payload),
    csrfToken,
  });
}

export async function renameNotebook(
  notebookId: string,
  payload: { title?: string; description?: string },
  csrfToken?: string,
): Promise<NotebookItem> {
  return apiFetch<NotebookItem>(
    `/api/notebooks/${encodeURIComponent(notebookId)}`,
    {
      method: "PATCH",
      body: JSON.stringify(payload),
      csrfToken,
    },
  );
}

export async function fetchNotebookDocuments(
  notebookId: string,
  params: { q?: string; status?: string; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<DocumentListResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.status) sp.set("status", params.status);
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  if (params.offset !== undefined) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch<DocumentListResponse>(
    `/api/notebooks/${encodeURIComponent(notebookId)}/documents${qs ? `?${qs}` : ""}`,
    { signal },
  );
}

export async function fetchDocuments(
  params: {
    q?: string;
    notebook_id?: string;
    limit?: number;
    offset?: number;
  } = {},
  signal?: AbortSignal,
): Promise<DocumentListResponse> {
  const sp = new URLSearchParams();
  if (params.q) sp.set("q", params.q);
  if (params.notebook_id) sp.set("notebook_id", params.notebook_id);
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  if (params.offset !== undefined) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch<DocumentListResponse>(`/api/documents${qs ? `?${qs}` : ""}`, {
    signal,
  });
}

export async function fetchDocumentDetail(
  documentId: string,
  signal?: AbortSignal,
): Promise<DocumentDetailResponse> {
  return apiFetch<DocumentDetailResponse>(
    `/api/documents/${encodeURIComponent(documentId)}`,
    {
      signal,
    },
  );
}

export async function fetchVersionProgress(
  versionId: string,
  signal?: AbortSignal,
): Promise<ProcessingProgressItem> {
  return apiFetch<ProcessingProgressItem>(
    `/api/document-versions/${encodeURIComponent(versionId)}/progress`,
    { signal },
  );
}

export async function fetchVersionCitations(
  versionId: string,
  signal?: AbortSignal,
): Promise<{ document_version_id: string; citations: CitationItem[] }> {
  return apiFetch<{ document_version_id: string; citations: CitationItem[] }>(
    `/api/document-versions/${encodeURIComponent(versionId)}/citations`,
    { signal },
  );
}

export async function fetchCitation(
  citationId: string,
  signal?: AbortSignal,
): Promise<CitationItem> {
  return apiFetch<CitationItem>(
    `/api/citations/${encodeURIComponent(citationId)}`,
    { signal },
  );
}

export function documentVersionContentUrl(
  versionId: string,
  download = false,
): string {
  const base = `/api/document-versions/${encodeURIComponent(versionId)}/content`;
  return download ? `${base}?download=1` : base;
}

export type TranslationExportFormat = "vi" | "bilingual";

export function documentTranslationExportUrl(
  versionId: string,
  params: { format: TranslationExportFormat; jobId?: string | null },
): string {
  const sp = new URLSearchParams({ format: params.format });
  if (params.jobId) sp.set("job_id", params.jobId);
  return `/api/document-versions/${encodeURIComponent(versionId)}/translation/export?${sp.toString()}`;
}

export async function fetchDocumentTranslationExportPdf(
  versionId: string,
  params: { format: TranslationExportFormat; jobId?: string | null },
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(
    documentTranslationExportUrl(versionId, params),
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: { Accept: "application/pdf, application/json" },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const blob = await response.blob();
  if (!blob.size) {
    throw new ApiError(502, "EMPTY_EXPORT_PDF", "Tệp PDF xuất ra bị trống.");
  }
  return blob;
}

export async function fetchProtectedPdfBytes(
  versionId: string,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  const response = await fetch(documentVersionContentUrl(versionId, false), {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    signal,
  });
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const buf = await response.arrayBuffer();
  return new Uint8Array(buf);
}

export async function uploadNotebookPdf(
  notebookId: string,
  file: File,
  options: {
    title?: string;
    autoTranslate?: boolean;
    translationContext?: string;
    translationEstimateId?: string | null;
    translationConfirmed?: boolean;
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<UploadDocumentResponse> {
  const form = new FormData();
  form.append("file", file, file.name);
  if (options.title?.trim()) {
    form.append("title", options.title.trim());
  }
  if (options.autoTranslate) {
    form.append("auto_translate", "true");
    form.append("translation_model", "lexora");
    form.append("source_language", "en");
    form.append("target_language", "vi");
    form.append(
      "translation_context",
      options.translationContext?.trim() || "general",
    );
    form.append(
      "translation_confirmed",
      String(options.translationConfirmed === true),
    );
    if (options.translationConfirmed && options.translationEstimateId) {
      form.append("translation_estimate_id", options.translationEstimateId);
    }
  }
  return apiFetch<UploadDocumentResponse>(
    `/api/notebooks/${encodeURIComponent(notebookId)}/documents`,
    {
      method: "POST",
      body: form,
      headers: {
        "Idempotency-Key": options.idempotencyKey,
      },
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export interface TranslationEstimate {
  estimate_id?: string | null;
  requested_context?: string;
  effective_context?: string;
  fallback_reason?: string | null;
  glossary_version?: string | null;
  prompt_version?: string | null;
  splitter_version?: string | null;
  estimated_tokens: number;
  model: string;
  provider_mode: string;
  source_language: string;
  target_language: string;
  scope: string;
  external_processing: boolean;
  available: boolean;
  text_available?: boolean;
  unavailable_reason?: string | null;
}
export interface TranslationJob {
  id: string;
  document_version_id?: string;
  status: string;
  operation_id: string | null;
  model: string;
  source_language: string;
  target_language: string;
  context: string;
  requested_context?: string;
  effective_context?: string;
  glossary_version?: string | null;
  fallback_reason?: string | null;
  prompt_version: string;
  splitter_version?: string | null;
  scope?: string;
  total_batches: number;
  completed_batches: number;
  error_code?: string | null;
  error_message?: string | null;
  is_simulated: boolean | number;
  estimated_tokens: number;
  created_at?: number;
  updated_at?: number;
}
export interface TranslationSentence {
  source_sentence_id: string;
  document_version_id: string;
  block_id: string;
  page_number: number;
  source_text: string;
  target_text: string;
  sentence_index: number;
  start_offset: number;
  end_offset: number;
  rects: number[][];
  precision: "sentence" | "block";
  warnings?: string[];
}
export interface TranslationBlock {
  block_id: string;
  page_number: number;
  source_text: string;
  target_text: string;
  original_target_text?: string | null;
  edit_revision?: number;
  bbox: number[];
  is_simulated: boolean | number;
  edited_at?: number | null;
  job_id?: string | null;
  context?: string;
  prompt_version?: string;
  sentences?: TranslationSentence[];
}
export interface DocumentTranslation {
  job: TranslationJob | null;
  blocks: TranslationBlock[];
  needs_ocr_pages: number[];
  export_supported?: boolean;
  proofreading_supported?: boolean;
}

export async function estimateUploadTranslation(
  file: File,
  translationContext: string,
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<TranslationEstimate> {
  const form = new FormData();
  form.append("file", file, file.name);
  form.append("translation_context", translationContext.trim() || "general");
  return apiFetch<TranslationEstimate>("/api/translation-estimate", {
    method: "POST",
    body: form,
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export async function fetchDocumentTranslation(
  versionId: string,
  params: { context?: string; job_id?: string } = {},
  signal?: AbortSignal,
): Promise<DocumentTranslation> {
  const sp = new URLSearchParams();
  if (params.context) sp.set("context", params.context);
  if (params.job_id) sp.set("job_id", params.job_id);
  const qs = sp.toString();
  return apiFetch<DocumentTranslation>(
    `/api/document-versions/${encodeURIComponent(versionId)}/translation${qs ? `?${qs}` : ""}`,
    { signal },
  );
}

export async function updateTranslationBlock(
  versionId: string,
  blockId: string,
  payload: {
    target_text: string;
    job_id: string;
    edit_revision: number;
  },
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<TranslationBlock> {
  return apiFetch<TranslationBlock>(
    `/api/document-versions/${encodeURIComponent(versionId)}/translation/blocks/${encodeURIComponent(blockId)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        target_text: payload.target_text,
        job_id: payload.job_id,
        edit_revision: payload.edit_revision,
      }),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function revertTranslationBlock(
  versionId: string,
  blockId: string,
  payload: {
    job_id: string;
    edit_revision: number;
  },
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<TranslationBlock> {
  return apiFetch<TranslationBlock>(
    `/api/document-versions/${encodeURIComponent(versionId)}/translation/blocks/${encodeURIComponent(blockId)}/revert`,
    {
      method: "POST",
      body: JSON.stringify({
        job_id: payload.job_id,
        edit_revision: payload.edit_revision,
      }),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export function documentTranslationPageImageUrl(
  versionId: string,
  pageNumber: number,
  params: { jobId: string; width?: number },
): string {
  const sp = new URLSearchParams();
  sp.set("job_id", params.jobId);
  if (params.width !== undefined && Number.isFinite(params.width)) {
    const clampedWidth = Math.max(
      640,
      Math.min(2400, Math.round(params.width)),
    );
    sp.set("width", String(clampedWidth));
  }
  return `/api/document-versions/${encodeURIComponent(versionId)}/translation/pages/${encodeURIComponent(String(pageNumber))}?${sp.toString()}`;
}

export async function fetchDocumentTranslationPageImage(
  versionId: string,
  pageNumber: number,
  params: { jobId: string; width?: number },
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await fetch(
    documentTranslationPageImageUrl(versionId, pageNumber, params),
    {
      method: "GET",
      credentials: "include",
      cache: "no-store",
      headers: {
        Accept: "image/png, application/json",
      },
      signal,
    },
  );
  if (!response.ok) {
    throw await parseErrorResponse(response);
  }
  const blob = await response.blob();
  if (!blob.size) {
    throw new ApiError(
      502,
      "EMPTY_TRANSLATION_PAGE_IMAGE",
      "Ảnh trang bản dịch trống.",
    );
  }
  return blob;
}

export async function estimateDocumentTranslation(
  versionId: string,
  params: {
    scope: "full_document" | "page" | "selection";
    context: string;
    page_number?: number;
    block_ids?: string[];
  },
  signal?: AbortSignal,
): Promise<TranslationEstimate> {
  const sp = new URLSearchParams({
    scope: params.scope,
    context: params.context.trim() || "general",
  });
  if (params.scope === "page" && params.page_number !== undefined) {
    sp.set("page_number", String(params.page_number));
  }
  if (params.scope === "selection" && params.block_ids?.length) {
    sp.set("block_ids", params.block_ids.join(","));
  }
  return apiFetch<TranslationEstimate>(
    `/api/document-versions/${encodeURIComponent(versionId)}/translation-estimate?${sp.toString()}`,
    { signal },
  );
}

export async function createDocumentTranslation(
  versionId: string,
  payload: {
    model?: string;
    source_language?: string;
    target_language?: string;
    context: string;
    scope: "full_document" | "page" | "selection";
    page_number?: number;
    block_ids?: string[];
    confirmed: boolean;
    estimate_id?: string | null;
  },
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<TranslationJob & { reused?: boolean }> {
  const body: Record<string, unknown> = {
    model: payload.model ?? "lexora",
    source_language: payload.source_language ?? "en",
    target_language: payload.target_language ?? "vi",
    context: payload.context.trim() || "general",
    scope: payload.scope,
    confirmed: payload.confirmed,
  };
  if (payload.scope === "page" && payload.page_number !== undefined) {
    body.page_number = payload.page_number;
  }
  if (payload.scope === "selection" && payload.block_ids?.length) {
    body.block_ids = payload.block_ids;
  }
  if (payload.estimate_id) {
    body.estimate_id = payload.estimate_id;
  }
  return apiFetch<TranslationJob & { reused?: boolean }>(
    `/api/document-versions/${encodeURIComponent(versionId)}/translation`,
    {
      method: "POST",
      headers: { "Idempotency-Key": options.idempotencyKey },
      body: JSON.stringify(body),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

/* Day 08 Authorized Retrieval API Contracts */

export type RetrievalScope =
  | { type: "document_versions"; ids: string[] }
  | { type: "notebook"; ids: [string] }
  | { type: "library" };

export interface RetrievalSpan {
  block_id: string;
  source_sentence_id: string | null;
  page_number: number;
  precision: "sentence" | "block" | "region" | "page";
  rects: number[][];
}

export interface RetrievalHit {
  rank: number;
  document_id: string;
  document_version_id: string;
  version_number: number;
  title: string;
  page_number: number;
  excerpt: string;
  matched_language: string;
  spans: RetrievalSpan[];
  notebook_id?: string;
}

export interface RetrievalSearchRequest {
  query: string;
  scope: RetrievalScope;
  top_k?: number;
  context?: string;
}

export interface RetrievalSearchResponse {
  mode: string;
  results: RetrievalHit[];
  warnings: string[];
}

export interface RetrievalResolveRequest {
  document_version_id: string;
  block_id: string;
  source_sentence_id: string | null;
}

export async function searchRetrieval(
  payload: RetrievalSearchRequest,
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<RetrievalSearchResponse> {
  return apiFetch<RetrievalSearchResponse>("/api/retrieval/search", {
    method: "POST",
    body: JSON.stringify({
      query: payload.query,
      scope: payload.scope,
      top_k: payload.top_k ?? 5,
      context: payload.context ?? "general",
    }),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

export async function resolveRetrieval(
  payload: RetrievalResolveRequest,
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<RetrievalHit> {
  return apiFetch<RetrievalHit>("/api/retrieval/resolve", {
    method: "POST",
    body: JSON.stringify({
      document_version_id: payload.document_version_id,
      block_id: payload.block_id,
      source_sentence_id: payload.source_sentence_id ?? null,
    }),
    csrfToken: options.csrfToken,
    signal: options.signal,
    skipWorkspaceNotify: true,
  });
}

/* Day 08 Luna Vision API Contracts (docs/day08-vision.md) */

export type VisionPurpose =
  | "vision_ocr"
  | "table_extraction"
  | "figure_understanding";

export type VisionJobStatus =
  | "held"
  | "dispatched"
  | "unknown"
  | "needs_review"
  | "completed"
  | "failed"
  | "cancelled";

export type VisionPrecision = "page" | "region";

export interface VisionRegionItem {
  region_id: string;
  page_number: number;
  crop_rect: number[] | null;
  purpose: VisionPurpose;
  reason: string;
  cached: boolean;
  job_id: string | null;
  status: VisionJobStatus | string | null;
}

export interface VisionInventoryResponse {
  document_version_id: string;
  page_count: number;
  is_simulated: boolean | number;
  available: boolean;
  unavailable_reason?: string | null;
  regions: VisionRegionItem[];
}

export interface VisionEstimateResponse {
  estimate_id: string;
  expires_at: number;
  region_id: string;
  estimated_tokens: number;
  estimated_cost: number | null;
  model: string;
  is_simulated: boolean | number;
  external_processing: boolean;
  available: boolean;
  unavailable_reason?: string | null;
  cached: boolean;
  job_id?: string | null;
}

export interface VisionJobResponse {
  id: string;
  document_version_id: string;
  page_number: number;
  crop_rect: number[] | null;
  purpose: VisionPurpose;
  status: VisionJobStatus;
  precision: VisionPrecision;
  is_simulated: boolean | number;
  cached: boolean;
  operation_id: string | null;
  held_tokens: number;
  provider_tokens: number;
  plan_charged_tokens: number;
  released_tokens: number;
  text: string | null;
  error_code?: string | null;
  error_message?: string | null;
}

export async function fetchDocumentVision(
  versionId: string,
  signal?: AbortSignal,
): Promise<VisionInventoryResponse> {
  return apiFetch<VisionInventoryResponse>(
    `/api/document-versions/${encodeURIComponent(versionId)}/vision`,
    { signal },
  );
}

export async function estimateDocumentVision(
  versionId: string,
  regionId: string,
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<VisionEstimateResponse> {
  return apiFetch<VisionEstimateResponse>(
    `/api/document-versions/${encodeURIComponent(versionId)}/vision-estimate`,
    {
      method: "POST",
      body: JSON.stringify({ region_id: regionId }),
      csrfToken: options.csrfToken,
      signal: options.signal,
      skipWorkspaceNotify: true,
    },
  );
}

export async function createDocumentVisionJob(
  versionId: string,
  payload: {
    region_id: string;
    estimate_id: string;
    confirmed: true;
  },
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<VisionJobResponse> {
  return apiFetch<VisionJobResponse>(
    `/api/document-versions/${encodeURIComponent(versionId)}/vision-jobs`,
    {
      method: "POST",
      headers: { "Idempotency-Key": options.idempotencyKey },
      body: JSON.stringify(payload),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function fetchVisionJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<VisionJobResponse> {
  return apiFetch<VisionJobResponse>(
    `/api/vision-jobs/${encodeURIComponent(jobId)}`,
    { signal },
  );
}

export async function cancelVisionJob(
  jobId: string,
  options: { csrfToken?: string; signal?: AbortSignal } = {},
): Promise<VisionJobResponse> {
  return apiFetch<VisionJobResponse>(
    `/api/vision-jobs/${encodeURIComponent(jobId)}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({}),
      csrfToken: options.csrfToken,
      signal: options.signal,
    },
  );
}

export async function fetchIngestionJob(
  jobId: string,
  signal?: AbortSignal,
): Promise<IngestionJobItem> {
  return apiFetch<IngestionJobItem>(
    `/api/ingestion-jobs/${encodeURIComponent(jobId)}`,
    {
      signal,
    },
  );
}

export async function fetchVersionPages(
  versionId: string,
  signal?: AbortSignal,
): Promise<VersionPagesResponse> {
  return apiFetch<VersionPagesResponse>(
    `/api/document-versions/${encodeURIComponent(versionId)}/pages`,
    { signal },
  );
}

export async function fetchUploadUsage(
  signal?: AbortSignal,
): Promise<UploadUsageSummary> {
  return apiFetch<UploadUsageSummary>("/api/user/upload-usage", { signal });
}

export async function fetchUserQuota(
  signal?: AbortSignal,
): Promise<UserQuotaResponse> {
  return apiFetch<UserQuotaResponse>("/api/user/quota", { signal });
}

export async function fetchUserUsageHistory(
  params: { billing_period?: string; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<UserUsageHistoryResponse> {
  const sp = new URLSearchParams();
  if (params.billing_period) sp.set("billing_period", params.billing_period);
  if (params.limit !== undefined) sp.set("limit", String(params.limit));
  if (params.offset !== undefined) sp.set("offset", String(params.offset));
  const qs = sp.toString();
  return apiFetch<UserUsageHistoryResponse>(
    `/api/user/usage${qs ? `?${qs}` : ""}`,
    { signal },
  );
}

export async function fetchUserDailyUsage(
  days = 84,
  signal?: AbortSignal,
): Promise<UserDailyUsageResponse> {
  const sp = new URLSearchParams({ days: String(days) });
  return apiFetch<UserDailyUsageResponse>(
    `/api/user/usage/daily?${sp.toString()}`,
    { signal },
  );
}

export async function createAiOperation(
  payload: CreateAiOperationPayload,
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<AiOperationItem> {
  return apiFetch<AiOperationItem>("/api/ai/operations", {
    method: "POST",
    body: JSON.stringify(payload),
    headers: {
      "Idempotency-Key": options.idempotencyKey,
    },
    csrfToken: options.csrfToken,
    signal: options.signal,
  });
}

export async function fetchAiOperation(
  operationId: string,
  signal?: AbortSignal,
): Promise<AiOperationItem> {
  return apiFetch<AiOperationItem>(
    `/api/ai/operations/${encodeURIComponent(operationId)}`,
    {
      signal,
    },
  );
}

export async function cancelAiOperation(
  operationId: string,
  csrfToken?: string,
  signal?: AbortSignal,
): Promise<AiOperationItem> {
  return apiFetch<AiOperationItem>(
    `/api/ai/operations/${encodeURIComponent(operationId)}/cancel`,
    {
      method: "POST",
      body: JSON.stringify({}),
      csrfToken,
      signal,
    },
  );
}

/* Day 09 Grounded Q&A API Contracts */

export type QaScope = "document" | "page" | "selection";

export interface QaSelectionItem {
  block_id: string;
  source_sentence_id: string | null;
}

export type QaAnswerStatus =
  | "answered"
  | "insufficient_evidence"
  | "pending"
  | "provider_error"
  | "cancelled";

export type QaBillingStatus =
  | "no_charge"
  | "held"
  | "dispatched"
  | "unknown"
  | "settled"
  | "released";

export interface QaClaim {
  text: string;
  citation_ids: string[];
}

export interface QaCitationSummary {
  id: string;
  document_version_id: string;
  page_number: number;
  label: string;
}

export interface QaUsageSummary {
  billing_period: string | null;
  available_before: number | null;
  reserved_tokens: number | null;
  held_tokens: number | null;
  provider_tokens: number | null;
  plan_charged_tokens: number | null;
  released_tokens: number | null;
  available_after: number | null;
}

export interface QaAnswerResponse {
  answer_id: string;
  operation_id: string | null;
  answer_status: QaAnswerStatus;
  billing_status: QaBillingStatus;
  is_simulated: boolean;
  reused: boolean;
  reason: string | null;
  claims: QaClaim[];
  citations: QaCitationSummary[];
  usage: QaUsageSummary | null;
}

export interface QaResolvedCitationHit extends RetrievalHit {
  id: string;
  label: string;
}

export interface CreateQaAnswerPayload {
  document_version_id: string;
  prompt: string;
  model?: "lexora_ai" | string;
  context?: string;
  scope: QaScope;
  page_number?: number;
  selection?: QaSelectionItem[];
}

export async function createQaAnswer(
  payload: CreateQaAnswerPayload,
  options: {
    idempotencyKey: string;
    csrfToken?: string;
    signal?: AbortSignal;
  },
): Promise<QaAnswerResponse> {
  const body: Record<string, unknown> = {
    document_version_id: payload.document_version_id,
    prompt: payload.prompt,
    model: payload.model || "lexora_ai",
    context: payload.context || "general",
    scope: payload.scope,
  };
  if (payload.scope === "page" && payload.page_number !== undefined) {
    body.page_number = payload.page_number;
  }
  if (payload.scope === "selection" && payload.selection) {
    body.selection = payload.selection.map((item) => ({
      block_id: item.block_id,
      source_sentence_id: item.source_sentence_id ?? null,
    }));
  }
  return apiFetch<QaAnswerResponse>("/api/qa/answers", {
    method: "POST",
    body: JSON.stringify(body),
    headers: {
      "Idempotency-Key": options.idempotencyKey,
    },
    csrfToken: options.csrfToken,
    signal: options.signal,
  });
}

export async function fetchQaAnswer(
  answerId: string,
  signal?: AbortSignal,
): Promise<QaAnswerResponse> {
  return apiFetch<QaAnswerResponse>(
    `/api/qa/answers/${encodeURIComponent(answerId)}`,
    { signal },
  );
}

export async function resolveQaCitation(
  answerId: string,
  citationId: string,
  signal?: AbortSignal,
): Promise<QaResolvedCitationHit> {
  return apiFetch<QaResolvedCitationHit>(
    `/api/qa/answers/${encodeURIComponent(answerId)}/citations/${encodeURIComponent(citationId)}`,
    { signal },
  );
}
