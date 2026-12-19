"""Additive Day 06 migrations; no document contents or secret values in job metadata."""

SQL = """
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
"""


def migrate(conn):
    for statement in SQL.split(";"):
        if statement.strip():
            conn.execute(statement)
    job_columns = {r[1] for r in conn.execute("PRAGMA table_info(translation_jobs)")}
    for name, default in (("provider_mode", "mock"), ("provider_model", "")):
        if name not in job_columns:
            conn.execute(f"ALTER TABLE translation_jobs ADD COLUMN {name} TEXT NOT NULL DEFAULT '{default}'")
    columns = {r[1] for r in conn.execute("PRAGMA table_info(ai_operations)")}
    for name in (
        "is_simulated",
        "provider_input_tokens",
        "provider_output_tokens",
        "provider_reported_tokens",
        "usage_overrun_tokens",
    ):
        if name not in columns:
            default = 1 if name == "is_simulated" else 0
            conn.execute(f"ALTER TABLE ai_operations ADD COLUMN {name} INTEGER NOT NULL DEFAULT {default}")
