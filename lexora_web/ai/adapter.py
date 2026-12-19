"""Live token allowance without nested PostgreSQL write transactions."""
from __future__ import annotations

import time
from contextlib import nullcontext

import psycopg

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.ingestion.accounting import current_billing_period

from .policy import plan_spec


class TokenLedgerAllowanceAdapter:
    def __init__(self, db: LexoraDatabase, settings: WebSettings) -> None:
        self.db, self.settings = db, settings

    def has_available_tokens(self, user_id: str, plan_code: str, *,
                             conn: psycopg.Connection | None = None, now: int | None = None,
                             billing_period: str | None = None) -> tuple[bool, bool]:
        now = int(time.time()) if now is None else now
        period = billing_period or current_billing_period(now)
        with self.db.connect() if conn is None else nullcontext(conn) as tx:
            user = tx.execute('SELECT status,plan_code FROM users WHERE id=%s', (user_id,)).fetchone()
            state = tx.execute('SELECT * FROM user_plan_states WHERE user_id=%s', (user_id,)).fetchone()
            if not user or user['status'] != 'active' or (state and (
                state['plan_status'] != 'active' or (state['expires_at'] is not None and state['expires_at'] <= now)
            )):
                return False, False
            plan = state['plan_code'] if state else user['plan_code']
            spec = plan_spec(plan)
            row = tx.execute("""SELECT granted_tokens-settled_tokens-held_tokens FROM token_buckets
                WHERE user_id=%s AND billing_period=%s AND bucket='total'""", (user_id, period)).fetchone()
            # An uninitialized period has its full policy grant; no sample balance is used.
            return (row[0] if row else spec.total) > 0, False
