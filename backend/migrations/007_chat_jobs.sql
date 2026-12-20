CREATE TABLE chat_job_worker (singleton boolean PRIMARY KEY CHECK(singleton), heartbeat bigint NOT NULL);
CREATE TABLE chat_jobs(
 id text PRIMARY KEY,owner_id text NOT NULL REFERENCES users ON DELETE CASCADE,task text NOT NULL,
 input jsonb,output jsonb,state text NOT NULL CHECK(state IN ('queued','running','done','cancelled','failed')),
 created_at bigint NOT NULL,elapsed_ms int
);
CREATE INDEX chat_job_queue ON chat_jobs(created_at) WHERE state='queued';
