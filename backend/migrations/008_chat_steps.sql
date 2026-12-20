-- Keep operation-level usage when private conversations are erased.
-- The run reference groups at most three independent ledger operations.
ALTER TABLE chat_meter ADD COLUMN run_id text REFERENCES chat_runs(id) ON DELETE SET NULL,
 ADD COLUMN step smallint NOT NULL DEFAULT 1 CHECK (step BETWEEN 1 AND 3);
UPDATE chat_meter m SET run_id=r.id FROM chat_runs r WHERE r.operation_id=m.operation_id;
CREATE UNIQUE INDEX chat_meter_step ON chat_meter(run_id,step) WHERE run_id IS NOT NULL;
