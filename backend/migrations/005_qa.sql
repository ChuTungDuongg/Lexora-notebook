-- Private projections disappear with the PDF. The financial journal is independent.
CREATE TABLE qa_meter (
 operation_id text PRIMARY KEY REFERENCES ai_operations(id) ON DELETE CASCADE,
 model text NOT NULL, cached_tokens bigint CHECK (cached_tokens >= 0)
);
CREATE TABLE qa_answers (
 id text PRIMARY KEY,
 owner_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_key text NOT NULL, fingerprint text NOT NULL,
 document_version_id text NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
 revision text NOT NULL, config jsonb NOT NULL,
 operation_id text UNIQUE,
 billing_period text NOT NULL, available_before bigint NOT NULL CHECK (available_before >= 0),
 available_after bigint CHECK (available_after >= 0),
 state text NOT NULL CHECK (state IN ('pending','answered','insufficient_evidence','provider_error','cancelled')),
 reason text, claims jsonb NOT NULL DEFAULT '[]',
 created_at bigint NOT NULL,
 UNIQUE(owner_id,request_key), UNIQUE(id,document_version_id),
 FOREIGN KEY(operation_id,owner_id,document_version_id)
 REFERENCES ai_operations(id,owner_id,document_version_id)
);
CREATE TABLE qa_evidence (
 answer_id text NOT NULL, document_version_id text NOT NULL,
 id text PRIMARY KEY, rank int NOT NULL CHECK (rank BETWEEN 1 AND 20),
 block_id text NOT NULL, source_sentence_id text, digest text NOT NULL,
 UNIQUE(answer_id,rank),
 FOREIGN KEY(answer_id,document_version_id) REFERENCES qa_answers(id,document_version_id) ON DELETE CASCADE,
 FOREIGN KEY(block_id,document_version_id) REFERENCES document_blocks(id,document_version_id) ON DELETE CASCADE
);
CREATE INDEX idx_qa_sources ON qa_evidence(block_id,document_version_id);
CREATE INDEX idx_qa_version ON qa_answers(document_version_id);
CREATE INDEX idx_qa_pending ON qa_answers(created_at) WHERE state='pending';
