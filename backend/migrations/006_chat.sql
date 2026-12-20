-- Only chat can have no PDF. Legacy QA and Vision composite keys stay intact.
ALTER TABLE ai_operations DROP CONSTRAINT ai_operations_operation_type_check,
 ALTER COLUMN document_id DROP NOT NULL, ALTER COLUMN document_version_id DROP NOT NULL,
 ADD CHECK(operation_type IN ('qa','translate','vision_ocr','table_extraction','figure_understanding','chat')),
 ADD CHECK ((operation_type='chat' AND document_id IS NULL AND document_version_id IS NULL AND subsidy_eligible=0)
 OR (operation_type<>'chat' AND document_id IS NOT NULL AND document_version_id IS NOT NULL)),
 ADD UNIQUE(id,owner_id);

CREATE TABLE chat_requests(
 owner_id text REFERENCES users ON DELETE CASCADE, key text, fingerprint text NOT NULL,
 resource text NOT NULL, created_at bigint NOT NULL, PRIMARY KEY(owner_id,key)
);
CREATE INDEX chat_request_time ON chat_requests(owner_id,created_at);
CREATE TABLE chat_preferences(
 owner_id text PRIMARY KEY REFERENCES users ON DELETE CASCADE,
 enabled boolean NOT NULL DEFAULT false, revision bigint NOT NULL DEFAULT 0
);
CREATE TABLE chat_memory(
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES chat_preferences ON DELETE CASCADE,
 body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 500)
);
CREATE INDEX chat_memory_owner ON chat_memory(owner_id);
CREATE TABLE chat_conversations(
 id text PRIMARY KEY, owner_id text NOT NULL REFERENCES users ON DELETE CASCADE,
 title text NOT NULL DEFAULT 'Cuộc trò chuyện mới',title_source text NOT NULL DEFAULT 'pending',
 title_version int NOT NULL DEFAULT 1,first_question_id text, revision bigint NOT NULL DEFAULT 1,
 pinned boolean NOT NULL DEFAULT false, archived boolean NOT NULL DEFAULT false,
 temporary boolean NOT NULL DEFAULT false,session_id text,expires_at bigint,
 updated_at bigint NOT NULL, last_message_id text, UNIQUE(id,owner_id)
);
CREATE INDEX chat_recent ON chat_conversations(owner_id,archived,pinned DESC,updated_at DESC,id DESC);
CREATE TABLE chat_runs(
 id text PRIMARY KEY, owner_id text NOT NULL,conversation_id text NOT NULL,
 operation_id text UNIQUE, thread_id text UNIQUE NOT NULL, model text NOT NULL,simulated boolean NOT NULL,
 state text NOT NULL CHECK(state IN ('pending','running','awaiting_approval','completed','failed','cancelled','insufficient_evidence')),
 reason text,scope jsonb NOT NULL,options jsonb NOT NULL,created_at bigint NOT NULL,
 memory_revision bigint,coverage jsonb NOT NULL DEFAULT '{}',elapsed_ms integer,graph_version text NOT NULL,
 UNIQUE(id,conversation_id), FOREIGN KEY(conversation_id,owner_id) REFERENCES chat_conversations(id,owner_id) ON DELETE CASCADE,
 FOREIGN KEY(operation_id,owner_id) REFERENCES ai_operations(id,owner_id)
);
CREATE UNIQUE INDEX chat_active ON chat_runs(conversation_id) WHERE state IN ('pending','running','awaiting_approval');
CREATE INDEX chat_runs_history ON chat_runs(conversation_id,created_at);
CREATE TABLE chat_messages(
 id text PRIMARY KEY,conversation_id text NOT NULL,run_id text NOT NULL,parent_message_id text,
 position bigint GENERATED ALWAYS AS IDENTITY,revision int NOT NULL DEFAULT 1,
 role text NOT NULL CHECK(role IN ('user','assistant')), body text NOT NULL,
 blocks jsonb NOT NULL DEFAULT '[]',created_at bigint NOT NULL,
 UNIQUE(run_id,role),UNIQUE(id,conversation_id),
 FOREIGN KEY(run_id,conversation_id) REFERENCES chat_runs(id,conversation_id) ON DELETE CASCADE,
 FOREIGN KEY(parent_message_id,conversation_id) REFERENCES chat_messages(id,conversation_id)
);
CREATE INDEX chat_message_order ON chat_messages(conversation_id,position);
CREATE TABLE chat_sources(
 run_id text REFERENCES chat_runs ON DELETE CASCADE,id text NOT NULL,version_id text NOT NULL,
 revision text NOT NULL,ref jsonb NOT NULL,digest text NOT NULL, PRIMARY KEY(run_id,id)
);
CREATE TABLE chat_events(
 event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,run_id text NOT NULL REFERENCES chat_runs ON DELETE CASCADE,
 kind text NOT NULL
);
CREATE INDEX chat_events_stream ON chat_events(run_id,event_id);
CREATE TABLE chat_attachments(
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users ON DELETE CASCADE,
 conversation_id text,created_at bigint NOT NULL, width int NOT NULL,height int NOT NULL,
 size int NOT NULL, data bytea NOT NULL, FOREIGN KEY(conversation_id,owner_id) REFERENCES chat_conversations(id,owner_id) ON DELETE CASCADE
);
CREATE TABLE chat_actions(
 id text PRIMARY KEY, run_id text UNIQUE NOT NULL REFERENCES chat_runs ON DELETE CASCADE,
 revision int NOT NULL DEFAULT 1, kind text NOT NULL, payload jsonb NOT NULL, expires_at bigint NOT NULL,decision text
);
CREATE TABLE chat_feedback(
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users ON DELETE CASCADE,action_id text UNIQUE NOT NULL,
 category text NOT NULL,body text NOT NULL,created_at bigint NOT NULL,status text NOT NULL DEFAULT 'open'
);
CREATE TABLE chat_evidence(
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users ON DELETE CASCADE,message_id text NOT NULL REFERENCES chat_messages ON DELETE CASCADE,
 citation_id text NOT NULL, UNIQUE(owner_id,message_id,citation_id)
);
CREATE TABLE chat_progress(
 owner_id text REFERENCES users ON DELETE CASCADE,card_id text REFERENCES chat_evidence ON DELETE CASCADE,
 attempts int NOT NULL,correct int NOT NULL,PRIMARY KEY(owner_id,card_id)
);
CREATE TABLE chat_meter(
 operation_id text PRIMARY KEY REFERENCES ai_operations ON DELETE CASCADE,model text NOT NULL,
 cached_tokens bigint,image_tokens bigint,elapsed_ms int,prompt_version text NOT NULL
);
-- PostgresSaver 3.3.0 schema, installed by this revision, never by an HTTP request.
CREATE TABLE checkpoint_migrations(v int PRIMARY KEY);
INSERT INTO checkpoint_migrations SELECT generate_series(0,9);
CREATE TABLE checkpoints(
 thread_id text REFERENCES chat_runs(thread_id) ON DELETE CASCADE,checkpoint_ns text NOT NULL DEFAULT '',
 checkpoint_id text,parent_checkpoint_id text,type text,checkpoint jsonb NOT NULL,metadata jsonb NOT NULL DEFAULT '{}',
 PRIMARY KEY(thread_id,checkpoint_ns,checkpoint_id));
CREATE TABLE checkpoint_blobs(
 thread_id text REFERENCES chat_runs(thread_id) ON DELETE CASCADE,checkpoint_ns text NOT NULL DEFAULT '',
 channel text,version text,type text NOT NULL,blob bytea,PRIMARY KEY(thread_id,checkpoint_ns,channel,version));
CREATE TABLE checkpoint_writes(
 thread_id text REFERENCES chat_runs(thread_id) ON DELETE CASCADE,checkpoint_ns text NOT NULL DEFAULT '',
 checkpoint_id text,task_id text,idx int,channel text NOT NULL,type text,blob bytea NOT NULL,task_path text NOT NULL DEFAULT '',
 PRIMARY KEY(thread_id,checkpoint_ns,checkpoint_id,task_id,idx));
