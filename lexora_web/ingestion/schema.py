"""Additive Day 04 persistence; usage intentionally survives document deletion."""
SCHEMA_SQL = """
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
"""


def migrate(conn):
    conn.executescript(SCHEMA_SQL)
