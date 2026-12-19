ALTER TABLE ai_operations DROP CONSTRAINT ai_operations_operation_type_check;
ALTER TABLE ai_operations ADD CHECK(operation_type IN
    ('qa','translate','vision_ocr','table_extraction','figure_understanding'));
ALTER TABLE ai_operations ADD UNIQUE (id,owner_id,document_version_id);

CREATE TABLE vision_jobs (
 operation_id text PRIMARY KEY,
 owner_id text NOT NULL, document_version_id text NOT NULL,
 region_id text NOT NULL, cache_key text NOT NULL,
 page_number bigint NOT NULL CHECK(page_number>0), region jsonb NOT NULL,
 provider_model text NOT NULL, prompt_revision text NOT NULL,
 state text NOT NULL CHECK(state IN ('held','dispatched','unknown','cancelled','failed','needs_review','completed')),
 lease_until bigint NOT NULL, attempt_id text UNIQUE REFERENCES ai_attempts(id),
 cached_input_tokens bigint, image_tokens bigint, elapsed_ms bigint, result jsonb,
 block_id text,
 FOREIGN KEY(operation_id,owner_id,document_version_id)
   REFERENCES ai_operations(id,owner_id,document_version_id),
 FOREIGN KEY(owner_id,document_version_id) REFERENCES document_versions(owner_id,id) ON DELETE CASCADE,
 FOREIGN KEY(block_id,document_version_id) REFERENCES document_blocks(id,document_version_id)
);
CREATE UNIQUE INDEX idx_vision_single ON vision_jobs(cache_key) WHERE state NOT IN ('cancelled','failed');
CREATE INDEX idx_vision_source ON vision_jobs(owner_id,document_version_id);
CREATE TABLE vision_keys (
 owner_id text NOT NULL, request_key text NOT NULL, fingerprint text NOT NULL,
 job_id text NOT NULL REFERENCES vision_jobs(operation_id) ON DELETE CASCADE,
 cache_hit boolean NOT NULL, created_at bigint NOT NULL, PRIMARY KEY(owner_id,request_key)
);
CREATE INDEX idx_vision_keys_job ON vision_keys(job_id);
CREATE TABLE provider_rate_cards (
 provider text NOT NULL, model text NOT NULL, valid_from bigint NOT NULL,
 valid_until bigint NOT NULL CHECK(valid_until>valid_from), currency text NOT NULL CHECK(currency='USD'),
 input_per_million numeric NOT NULL CHECK(input_per_million>=0),
 cached_per_million numeric NOT NULL CHECK(cached_per_million>=0),
 output_per_million numeric NOT NULL CHECK(output_per_million>=0),
 image_in_input boolean NOT NULL, verified boolean NOT NULL DEFAULT false,
 PRIMARY KEY(provider,model,valid_from)
);
