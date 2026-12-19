"""Additive, idempotent DDL; composite keys preserve tenant integrity.

The relational types and constraints are portable to PostgreSQL; connection
PRAGMA and parameter binding belong to the SQLite repository adapter.
"""
SCHEMA_SQL = """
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
"""


def migrate(conn):
    conn.executescript(SCHEMA_SQL)
