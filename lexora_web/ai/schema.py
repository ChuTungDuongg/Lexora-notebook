"""Additive, repeatable Day 05 SQLite migration."""
import sqlite3

SCHEMA_SQL = """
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
"""


def migrate(conn: sqlite3.Connection) -> None:
    # execute separately: executescript would implicitly commit a caller transaction.
    for statement in SCHEMA_SQL.split(';'):
        if statement.strip():
            conn.execute(statement)
