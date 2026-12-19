CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'staff', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'disabled')),
    plan_code TEXT NOT NULL DEFAULT 'free' CHECK (plan_code IN ('free', 'plus', 'pro', 'ultra')),
    permission_version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    UNIQUE (issuer, subject)
);

CREATE TABLE IF NOT EXISTS staff_grants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    scope TEXT NOT NULL,
    ticket_ids_json TEXT NOT NULL DEFAULT '[]',
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    granted_by TEXT NOT NULL,
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS auth_transactions (
    state TEXT PRIMARY KEY,
    nonce TEXT NOT NULL,
    code_verifier TEXT NOT NULL,
    redirect_to TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS dev_idp_codes (
    code TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    state TEXT NOT NULL,
    nonce TEXT NOT NULL,
    code_challenge TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    consumed_at INTEGER
);

CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id),
    csrf_token TEXT NOT NULL,
    permission_version INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    revoked_at INTEGER,
    last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_user_id TEXT,
    actor_role TEXT,
    action TEXT NOT NULL,
    resource TEXT NOT NULL,
    decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
    reason TEXT NOT NULL,
    metadata_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS desktop_releases (
    id TEXT PRIMARY KEY,
    os TEXT NOT NULL,
    arch TEXT NOT NULL,
    channel TEXT NOT NULL CHECK (channel IN ('stable', 'beta', 'internal')),
    version TEXT NOT NULL,
    minimum_supported_version TEXT NOT NULL,
    update_policy TEXT NOT NULL CHECK (update_policy IN ('optional', 'recommended', 'required')),
    status TEXT NOT NULL CHECK (status IN ('draft', 'published', 'revoked')),
    release_notes TEXT NOT NULL,
    download_url TEXT NOT NULL,
    published_at TEXT,
    revoked_at TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (os, arch, channel, version)
);

CREATE TABLE IF NOT EXISTS notebooks (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), title TEXT NOT NULL,
 description TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','archived')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id,id));
CREATE TABLE IF NOT EXISTS documents (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), notebook_id TEXT NOT NULL,
 title TEXT NOT NULL, original_filename TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Nghiên cứu',
 status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('pending','processing','ready','failed','archived')),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id,id),
 FOREIGN KEY(owner_id,notebook_id) REFERENCES notebooks(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS document_versions (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), document_id TEXT NOT NULL,
 version_number INTEGER NOT NULL CHECK(version_number >= 1), content_hash TEXT NOT NULL, storage_key TEXT NOT NULL,
 page_count INTEGER NOT NULL CHECK(page_count >= 1), file_size INTEGER NOT NULL CHECK(file_size >= 0),
 status TEXT NOT NULL DEFAULT 'ready' CHECK(status IN ('pending','processing','ready','failed')),
 created_at INTEGER NOT NULL, UNIQUE(owner_id,id), UNIQUE(document_id,version_number),
 FOREIGN KEY(owner_id,document_id) REFERENCES documents(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS document_processing_progress (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), document_version_id TEXT NOT NULL,
 stage TEXT NOT NULL DEFAULT 'completed', status TEXT NOT NULL CHECK(status IN ('queued','running','completed','failed')),
 progress INTEGER NOT NULL CHECK(progress >= 0 AND progress <= 100), pages_processed INTEGER NOT NULL DEFAULT 0,
 total_pages INTEGER NOT NULL DEFAULT 1, updated_at INTEGER NOT NULL,
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS citations (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), document_version_id TEXT NOT NULL,
 page_number INTEGER NOT NULL CHECK(page_number >= 1), excerpt TEXT NOT NULL, source_reference TEXT NOT NULL,
 bbox_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL,
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS resource_access_grants (
 id TEXT PRIMARY KEY, resource_type TEXT NOT NULL CHECK(resource_type IN ('notebook','document','document_version')),
 resource_id TEXT NOT NULL, owner_id TEXT NOT NULL REFERENCES users(id), grantee_user_id TEXT NOT NULL REFERENCES users(id),
 permission TEXT NOT NULL DEFAULT 'read' CHECK(permission IN ('read')), expires_at INTEGER, revoked_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_notebooks_owner_updated ON notebooks(owner_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_documents_owner_notebook_updated ON documents(owner_id,notebook_id,updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_doc_versions_owner_doc ON document_versions(owner_id,document_id);
CREATE INDEX IF NOT EXISTS idx_progress_owner_version ON document_processing_progress(owner_id,document_version_id);
CREATE INDEX IF NOT EXISTS idx_citations_owner_version ON citations(owner_id,document_version_id);
CREATE INDEX IF NOT EXISTS idx_resource_grants_lookup ON resource_access_grants(grantee_user_id,owner_id,resource_type,resource_id,revoked_at,expires_at);

CREATE TABLE IF NOT EXISTS upload_operations (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), operation_key TEXT NOT NULL,
 notebook_id TEXT NOT NULL, request_fingerprint TEXT NOT NULL, content_hash TEXT NOT NULL,
 document_id TEXT, document_version_id TEXT, job_id TEXT,
 status TEXT NOT NULL CHECK(status IN ('accepted','failed')), created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(owner_id,operation_key), FOREIGN KEY(owner_id,notebook_id) REFERENCES notebooks(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS notebook_content_dedup (
 owner_id TEXT NOT NULL REFERENCES users(id), notebook_id TEXT NOT NULL, content_hash TEXT NOT NULL,
 document_id TEXT NOT NULL, document_version_id TEXT NOT NULL, job_id TEXT NOT NULL, created_at INTEGER NOT NULL,
 PRIMARY KEY(owner_id,notebook_id,content_hash),
 FOREIGN KEY(owner_id,notebook_id) REFERENCES notebooks(owner_id,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,document_id) REFERENCES documents(owner_id,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS ingestion_jobs (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), document_version_id TEXT NOT NULL UNIQUE,
 status TEXT NOT NULL CHECK(status IN ('queued','running','retry_wait','completed','failed')),
 stage TEXT NOT NULL DEFAULT 'queued', total_pages INTEGER NOT NULL CHECK(total_pages >= 1),
 completed_pages INTEGER NOT NULL DEFAULT 0 CHECK(completed_pages >= 0), attempts INTEGER NOT NULL DEFAULT 0,
 max_attempts INTEGER NOT NULL DEFAULT 3, lease_owner TEXT, lease_token TEXT, lease_expires_at INTEGER,
 next_retry_at INTEGER, error_code TEXT, error_message TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS document_pages (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), document_version_id TEXT NOT NULL,
 page_number INTEGER NOT NULL CHECK(page_number >= 1), width REAL NOT NULL, height REAL NOT NULL,
 rotation INTEGER NOT NULL DEFAULT 0,
 extraction_status TEXT NOT NULL CHECK(extraction_status IN ('extracted','empty','needs_ocr','failed')),
 block_count INTEGER NOT NULL DEFAULT 0, engine_version TEXT NOT NULL DEFAULT 'songngu-layout-v2', extracted_at INTEGER NOT NULL,
 UNIQUE(owner_id,id), UNIQUE(document_version_id,page_number),
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS document_blocks (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), page_id TEXT NOT NULL,
 document_version_id TEXT NOT NULL, page_number INTEGER NOT NULL CHECK(page_number >= 1),
 block_index INTEGER NOT NULL CHECK(block_index >= 0), text TEXT NOT NULL, bbox_json TEXT NOT NULL,
 normalized_bbox_json TEXT NOT NULL, block_type TEXT NOT NULL DEFAULT 'text', font_size REAL NOT NULL DEFAULT 0,
 flags INTEGER NOT NULL DEFAULT 0, angle REAL NOT NULL DEFAULT 0, UNIQUE(page_id,block_index),
 FOREIGN KEY(owner_id,page_id) REFERENCES document_pages(owner_id,id) ON DELETE CASCADE,
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS upload_usage (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id), billing_period TEXT NOT NULL,
 operation_id TEXT NOT NULL, document_version_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'committed' CHECK(status IN ('committed')), created_at INTEGER NOT NULL,
 UNIQUE(owner_id,document_version_id));
CREATE INDEX IF NOT EXISTS idx_upload_ops_owner_dedup ON upload_operations(owner_id,notebook_id,content_hash);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_poll ON ingestion_jobs(status,next_retry_at,lease_expires_at,created_at);
CREATE INDEX IF NOT EXISTS idx_ingestion_jobs_owner ON ingestion_jobs(owner_id,document_version_id);
CREATE INDEX IF NOT EXISTS idx_doc_pages_owner_ver ON document_pages(owner_id,document_version_id,page_number);
CREATE INDEX IF NOT EXISTS idx_doc_blocks_owner_ver ON document_blocks(owner_id,document_version_id,page_number,block_index);
CREATE INDEX IF NOT EXISTS idx_upload_usage_owner_period ON upload_usage(owner_id,billing_period);

CREATE TABLE IF NOT EXISTS user_plan_states (
 user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, plan_code TEXT NOT NULL,
 plan_status TEXT NOT NULL DEFAULT 'active' CHECK(plan_status IN ('active','expired','suspended')),
 expires_at INTEGER, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS token_buckets (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, billing_period TEXT NOT NULL,
 bucket TEXT NOT NULL CHECK(bucket IN ('total','pro','ultra')),
 granted_tokens INTEGER NOT NULL CHECK(granted_tokens>=0),
 settled_tokens INTEGER NOT NULL DEFAULT 0 CHECK(settled_tokens>=0),
 held_tokens INTEGER NOT NULL DEFAULT 0 CHECK(held_tokens>=0),
 subsidized_tokens INTEGER NOT NULL DEFAULT 0 CHECK(subsidized_tokens>=0), updated_at INTEGER NOT NULL,
 PRIMARY KEY(user_id,billing_period,bucket), CHECK(settled_tokens+held_tokens<=granted_tokens));
CREATE TABLE IF NOT EXISTS ai_operations (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 idempotency_key TEXT NOT NULL, operation_type TEXT NOT NULL CHECK(operation_type IN ('qa','translate')),
 request_fingerprint TEXT NOT NULL, billing_period TEXT NOT NULL, plan_code TEXT NOT NULL,
 model_id TEXT NOT NULL, sub_bucket TEXT CHECK(sub_bucket IS NULL OR sub_bucket IN ('pro','ultra')),
 document_id TEXT NOT NULL, document_version_id TEXT NOT NULL, scope TEXT NOT NULL,
 client_source TEXT NOT NULL DEFAULT 'web',
 status TEXT NOT NULL CHECK(status IN ('held','dispatched','unknown','settled','released')),
 termination_reason TEXT, estimated_tokens INTEGER NOT NULL CHECK(estimated_tokens>=0),
 held_total_tokens INTEGER NOT NULL DEFAULT 0 CHECK(held_total_tokens>=0),
 held_sub_tokens INTEGER NOT NULL DEFAULT 0 CHECK(held_sub_tokens>=0),
 actual_tokens INTEGER NOT NULL DEFAULT 0 CHECK(actual_tokens>=0),
 plan_charged_tokens INTEGER NOT NULL DEFAULT 0 CHECK(plan_charged_tokens>=0),
 subsidized_tokens INTEGER NOT NULL DEFAULT 0 CHECK(subsidized_tokens>=0),
 released_tokens INTEGER NOT NULL DEFAULT 0 CHECK(released_tokens>=0),
 subsidy_eligible INTEGER NOT NULL DEFAULT 0 CHECK(subsidy_eligible IN (0,1)),
 result_text TEXT, error_code TEXT, error_message TEXT, cancel_requested_at INTEGER,
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
 UNIQUE(owner_id,idempotency_key));
CREATE TABLE IF NOT EXISTS ai_attempts (
 id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES ai_operations(id) ON DELETE CASCADE,
 attempt_number INTEGER NOT NULL CHECK(attempt_number>=1),
 status TEXT NOT NULL CHECK(status IN ('dispatched','unknown','settled','failed','cancelled')),
 max_cumulative_tokens INTEGER NOT NULL DEFAULT 0 CHECK(max_cumulative_tokens>=0),
 verified_tokens INTEGER NOT NULL DEFAULT 0 CHECK(verified_tokens>=0), error_code TEXT,
 dispatched_at INTEGER NOT NULL, finished_at INTEGER, UNIQUE(operation_id,attempt_number));
CREATE TABLE IF NOT EXISTS ai_usage_events (
 event_id TEXT PRIMARY KEY, operation_id TEXT NOT NULL REFERENCES ai_operations(id) ON DELETE CASCADE,
 attempt_id TEXT NOT NULL REFERENCES ai_attempts(id) ON DELETE CASCADE,
 sequence_no INTEGER NOT NULL DEFAULT 1, is_cumulative INTEGER NOT NULL DEFAULT 0 CHECK(is_cumulative IN (0,1)),
 reported_tokens INTEGER NOT NULL CHECK(reported_tokens>=0), delta_tokens INTEGER NOT NULL CHECK(delta_tokens>=0),
 is_final INTEGER NOT NULL DEFAULT 0 CHECK(is_final IN (0,1)), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS token_ledger_entries (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 billing_period TEXT NOT NULL, bucket TEXT NOT NULL CHECK(bucket IN ('total','pro','ultra')),
 operation_id TEXT NOT NULL REFERENCES ai_operations(id) ON DELETE CASCADE, attempt_id TEXT,
 entry_type TEXT NOT NULL CHECK(entry_type IN ('hold','settle_plan','settle_subsidy','release')),
 delta_held INTEGER NOT NULL DEFAULT 0, delta_settled INTEGER NOT NULL DEFAULT 0,
 delta_subsidy INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
 UNIQUE(operation_id,bucket,entry_type));
CREATE TABLE IF NOT EXISTS free_translation_subsidies (
 id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 billing_period TEXT NOT NULL, document_id TEXT NOT NULL, document_version_id TEXT NOT NULL,
 operation_id TEXT NOT NULL UNIQUE REFERENCES ai_operations(id) ON DELETE CASCADE, scope TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('active','settled','closed')),
 reserved_cap_tokens INTEGER NOT NULL DEFAULT 0 CHECK(reserved_cap_tokens>=0),
 subsidized_tokens INTEGER NOT NULL DEFAULT 0 CHECK(subsidized_tokens>=0),
 created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner_id,document_id));
CREATE TABLE IF NOT EXISTS subsidy_budget_caps (
 billing_period TEXT PRIMARY KEY, cap_tokens INTEGER NOT NULL CHECK(cap_tokens>=0), updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_ai_ops_owner_period_status ON ai_operations(owner_id,billing_period,status);
CREATE INDEX IF NOT EXISTS idx_ai_ops_owner_history ON ai_operations(owner_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS idx_ai_ops_owner_period_history ON ai_operations(owner_id,billing_period,created_at DESC,id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_ai_ops_owner_key ON ai_operations(owner_id,idempotency_key);
CREATE INDEX IF NOT EXISTS idx_subsidy_owner_period_status ON free_translation_subsidies(owner_id,billing_period,status);
CREATE INDEX IF NOT EXISTS idx_ledger_user_period_bucket ON token_ledger_entries(user_id,billing_period,bucket);
CREATE INDEX IF NOT EXISTS idx_attempt_operation ON ai_attempts(operation_id,attempt_number);

CREATE TABLE IF NOT EXISTS translation_jobs (
 id TEXT PRIMARY KEY,owner_id TEXT NOT NULL REFERENCES users(id),document_version_id TEXT NOT NULL,
 operation_id TEXT NOT NULL UNIQUE REFERENCES ai_operations(id),request_fingerprint TEXT NOT NULL,
 model TEXT NOT NULL,source_language TEXT NOT NULL,target_language TEXT NOT NULL,context TEXT NOT NULL,
 prompt_version TEXT NOT NULL,scope TEXT NOT NULL,page_number INTEGER,block_ids_json TEXT NOT NULL DEFAULT '[]',
 status TEXT NOT NULL CHECK(status IN ('waiting_ingestion','queued','running','paused','cancel_requested','cancelled','completed','partial','failed','unknown')),
 total_batches INTEGER NOT NULL DEFAULT 0,completed_batches INTEGER NOT NULL DEFAULT 0,
 estimated_tokens INTEGER NOT NULL,is_simulated INTEGER NOT NULL,
 lease_token TEXT,lease_generation INTEGER NOT NULL DEFAULT 0,lease_expires_at INTEGER,worker_id TEXT,
 error_code TEXT,error_message TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS translation_batches (
 id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES translation_jobs(id) ON DELETE CASCADE,
 batch_number INTEGER NOT NULL,block_ids_json TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'queued',
 attempt_id TEXT REFERENCES ai_attempts(id),max_output_tokens INTEGER NOT NULL,
 input_tokens INTEGER NOT NULL DEFAULT 0,output_tokens INTEGER NOT NULL DEFAULT 0,reported_tokens INTEGER NOT NULL DEFAULT 0,
 result_json TEXT,error_code TEXT,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,dispatched_at INTEGER,finished_at INTEGER,
 UNIQUE(job_id,batch_number));
CREATE TABLE IF NOT EXISTS translated_blocks (
 job_id TEXT NOT NULL REFERENCES translation_jobs(id) ON DELETE CASCADE,
 block_id TEXT NOT NULL REFERENCES document_blocks(id) ON DELETE CASCADE,
 target_text TEXT NOT NULL,edited_at INTEGER,created_at INTEGER NOT NULL,PRIMARY KEY(job_id,block_id));
CREATE TABLE IF NOT EXISTS translation_request_keys (
 owner_id TEXT NOT NULL REFERENCES users(id),request_key TEXT NOT NULL,job_id TEXT NOT NULL REFERENCES translation_jobs(id) ON DELETE CASCADE,
 request_fingerprint TEXT NOT NULL,PRIMARY KEY(owner_id,request_key));
CREATE INDEX IF NOT EXISTS idx_translation_queue ON translation_jobs(status,created_at);
CREATE INDEX IF NOT EXISTS idx_translation_version ON translation_jobs(owner_id,document_version_id,created_at);

CREATE TABLE IF NOT EXISTS worker_heartbeats (
 worker_id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('ingestion','translation')),
 last_seen_at INTEGER NOT NULL, interval_seconds INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_worker_heartbeat_kind ON worker_heartbeats(kind,last_seen_at DESC);
CREATE TABLE IF NOT EXISTS storage_reconciliation (
 storage_root TEXT NOT NULL, storage_key TEXT NOT NULL, kind TEXT NOT NULL,
 first_seen_at INTEGER NOT NULL, last_seen_at INTEGER NOT NULL, size_bytes INTEGER NOT NULL,
 PRIMARY KEY(storage_root,storage_key));
CREATE TABLE IF NOT EXISTS provider_key_controls (
 provider TEXT PRIMARY KEY CHECK(provider='luna'),
 active_alias TEXT NOT NULL CHECK(active_alias IN ('luna-primary','luna-secondary')),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 updated_at INTEGER NOT NULL, updated_by TEXT NOT NULL REFERENCES users(id));
CREATE TABLE IF NOT EXISTS mlops_evaluation_runs (
 id TEXT PRIMARY KEY, fixture_id TEXT NOT NULL, fixture_version TEXT NOT NULL,
 provider_mode TEXT NOT NULL CHECK(provider_mode IN ('mock','luna')),
 status TEXT NOT NULL CHECK(status IN ('passed','failed')),
 actual_json TEXT NOT NULL, checks_json TEXT NOT NULL,
 model_id TEXT NOT NULL, prompt_version TEXT NOT NULL,
 actor_user_id TEXT NOT NULL REFERENCES users(id), created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_mlops_runs_created ON mlops_evaluation_runs(created_at DESC,id);

CREATE TABLE IF NOT EXISTS admin_model_mappings (
                name TEXT PRIMARY KEY,
                model TEXT NOT NULL,
                provider TEXT NOT NULL DEFAULT 'OpenAI',
                updated_at INTEGER NOT NULL,
                updated_by TEXT
            );
ALTER TABLE translation_jobs ADD COLUMN provider_mode TEXT NOT NULL DEFAULT 'mock';
ALTER TABLE translation_jobs ADD COLUMN provider_model TEXT NOT NULL DEFAULT '';
ALTER TABLE ai_operations ADD COLUMN is_simulated INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ai_operations ADD COLUMN provider_input_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_operations ADD COLUMN provider_output_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_operations ADD COLUMN provider_reported_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_operations ADD COLUMN usage_overrun_tokens INTEGER NOT NULL DEFAULT 0;
