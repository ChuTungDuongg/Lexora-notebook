"""Operational views over PostgreSQL, with explicit units and no document content."""
from __future__ import annotations

import json
import math
import time
import uuid
from typing import Any

import psycopg
from fastapi import HTTPException

from backend.ai.policy import MODELS_BY_ID
from backend.worker_health import health

from .costs import services, totals
from .fixtures import FIXTURE_ID, FIXTURE_VERSION, PROMPT_VERSION, evaluate_fixture, fixture_metadata
from .keys import KEY_ALIASES, key_summary, resolve_key_reference


def window(from_ts: int | None, to_ts: int | None) -> dict[str, Any]:
    end = int(time.time()) if to_ts is None else to_ts
    start = max(0, end - 30 * 86400) if from_ts is None else from_ts
    if start > end:
        raise HTTPException(400, detail={'code': 'INVALID_TIME_WINDOW', 'message': 'Khoảng thời gian không hợp lệ.'})
    return {'from': start, 'to': end, 'unit': 'unix_seconds', 'bounds': 'inclusive'}


def columns(conn: psycopg.Connection, table: str) -> set[str]:
    # All callers use fixed internal table names, never request data.
    return {row[0] for row in conn.execute('SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema() AND table_name=%s', (table,))}


def _latency(values: list[float]) -> dict[str, Any]:
    ordered = sorted(values)
    def percentile(p: float) -> float | None:
        if not ordered:
            return None
        position = (len(ordered) - 1) * p
        low, high = math.floor(position), math.ceil(position)
        return round(ordered[low] + (ordered[high] - ordered[low]) * (position - low), 3)
    return {'p50_ms': percentile(.50), 'p95_ms': percentile(.95), 'p99_ms': percentile(.99),
            'sample_count': len(values), 'unit': 'milliseconds',
            'timestamp_resolution': 'seconds', 'method': 'linear_interpolation'}


class AdminOpsService:
    def __init__(self, db: Any, settings: Any) -> None:
        self.db, self.settings = db, settings

    def finops(self, period: dict[str, Any], limit: int, offset: int, **filters: Any) -> dict[str, Any]:
        with self.db.connect() as conn:
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
            names = columns(conn, 'ai_operations')
            simulated = 'o.is_simulated' if 'is_simulated' in names else '1'
            provider_report = 'o.provider_reported_tokens' if 'provider_reported_tokens' in names else '0'
            overrun = 'o.usage_overrun_tokens' if 'usage_overrun_tokens' in names else '0'
            rows = conn.execute(f"""SELECT o.id,o.operation_type,o.model_id,o.plan_code,o.billing_period,o.status,
                o.document_version_id,o.provider_input_tokens,o.provider_output_tokens,
                v.page_number,v.region_id,v.state vision_state,coalesce(v.elapsed_ms,cm.elapsed_ms) elapsed_ms,coalesce(v.cached_input_tokens,qm.cached_tokens,cm.cached_tokens) cached_input_tokens,coalesce(v.image_tokens,cm.image_tokens) image_tokens,
                COALESCE(k.hits,0) cache_hits,rc.input_per_million,rc.cached_per_million,rc.output_per_million,
                {simulated} AS is_simulated, {overrun} AS usage_overrun_tokens,
                GREATEST({provider_report},COALESCE(u.tokens,0)) AS provider_tokens,
                COALESCE(a.calls,0) AS call_count,COALESCE(l.held,0) AS held_tokens,
                COALESCE(l.charged,0) AS user_charged_tokens,COALESCE(l.released,0) AS released_tokens,
                COALESCE(l.subsidized,0) AS subsidized_tokens,COALESCE(l.reserved,0) AS reserved_tokens,
                COALESCE(s.reserved_cap_tokens,0) AS subsidy_reserved_tokens,
                COALESCE(s.subsidized_tokens,0) AS subsidy_recorded_tokens
                FROM ai_operations o
                LEFT JOIN vision_jobs v ON v.operation_id=o.id
                LEFT JOIN chat_meter cm ON cm.operation_id=o.id
                LEFT JOIN qa_meter qm ON qm.operation_id=o.id
                LEFT JOIN translation_jobs tj ON tj.operation_id=o.id
                LEFT JOIN (SELECT job_id,count(*) hits FROM vision_keys WHERE cache_hit GROUP BY job_id) k ON k.job_id=o.id
                LEFT JOIN LATERAL (SELECT input_per_million,cached_per_million,output_per_million
                    FROM provider_rate_cards WHERE verified AND provider='openai' AND image_in_input
                    AND model=coalesce(v.provider_model,tj.provider_model,qm.model,cm.model) AND valid_from<=o.created_at
                    AND valid_until>o.created_at ORDER BY valid_from DESC LIMIT 1) rc ON true
                LEFT JOIN (SELECT operation_id,COUNT(*) calls FROM ai_attempts GROUP BY operation_id) a ON a.operation_id=o.id
                LEFT JOIN (SELECT operation_id,SUM(delta_tokens) tokens FROM ai_usage_events GROUP BY operation_id) u
                    ON u.operation_id=o.id
                LEFT JOIN (SELECT operation_id,SUM(delta_held) held,SUM(delta_settled) charged,
                    SUM(delta_subsidy) subsidized,
                    SUM(CASE WHEN entry_type='hold' THEN delta_held ELSE 0 END) reserved,
                    SUM(CASE WHEN entry_type='release' THEN -delta_held ELSE 0 END) released
                    FROM token_ledger_entries WHERE bucket='total' GROUP BY operation_id) l ON l.operation_id=o.id
                LEFT JOIN free_translation_subsidies s ON s.operation_id=o.id
                WHERE o.created_at>=%s AND o.created_at<=%s ORDER BY o.created_at,o.id""",
                                (period['from'], period['to'])).fetchall()
        fields = ('provider_input_tokens','provider_output_tokens','cache_hits','held_tokens', 'user_charged_tokens', 'released_tokens', 'subsidized_tokens',
                  'reserved_tokens', 'provider_tokens', 'call_count', 'usage_overrun_tokens',
                  'subsidy_reserved_tokens', 'subsidy_recorded_tokens')
        # PostgreSQL SUM(bigint) returns Decimal. Keep the JSON token contract integral.
        rows = [{**dict(row), **{key: int(row[key]) for key in fields}} for row in rows]
        rows = [r for r in rows if all(value is None or r[key] == value for key, value in filters.items())]
        summary = totals(rows, fields)
        summary.update(settled_tokens=summary['user_charged_tokens'],
                       unknown_operations=sum(row['status'] == 'unknown' for row in rows),
                       operation_count=len(rows),
                       mock_provider_tokens=sum(row['provider_tokens'] for row in rows if row['is_simulated']),
                       real_provider_tokens=sum(row['provider_tokens'] for row in rows if not row['is_simulated']))
        groups: dict[tuple, dict[str, Any]] = {}
        for row in rows:
            key = (row['model_id'], row['plan_code'], row['billing_period'], bool(row['is_simulated']))
            if key not in groups:
                groups[key] = dict(zip(('model_id', 'plan_code', 'billing_period', 'is_simulated'), key, strict=True))
                groups[key].update({name: 0 for name in fields})
                groups[key]['operation_count'] = 0
            for name in fields:
                groups[key][name] += row[name]
            groups[key]['operation_count'] += 1
        breakdown = sorted(groups.values(), key=lambda row: (row['billing_period'], row['model_id'], row['plan_code'],
                                                            row['is_simulated']), reverse=True)
        service_breakdown = services(rows, fields)
        service_by_plan = services(rows, fields, by_plan=True)
        pricing = {'status': summary['pricing_status'], 'message': 'Chưa có dữ liệu giá', 'estimated_cost': summary['estimated_cost']}
        if summary['estimated_cost'] is not None:
            pricing.update(currency='USD', message='Chi phí ước tính theo bảng giá đã xác minh')
        elif summary['pricing_status'] == 'pending':
            pricing['message'] = 'Đang đối soát'
        return {'updated_at': int(time.time()), 'window': period, 'unit': 'tokens',
                'cohort': 'operations_created_in_window; lifetime events for those operations',
                'summary': summary, 'breakdown': breakdown[offset:offset + limit],
                'service_breakdown': service_breakdown, 'service_by_plan': service_by_plan,
                'total': len(breakdown), 'limit': limit, 'offset': offset,
                'pricing': pricing,
                'accounting_notes': ['Chỉ cộng bucket total; Pro/Ultra là hạn mức con.',
                                     'Usage cộng delta đã chống trùng; không cộng các mẫu tích lũy.',
                                     'Mock tách khỏi usage thật; không phải hóa đơn.']}

    def monitoring(self, period: dict[str, Any], limit: int, offset: int, *, actor_user_id: str | None,
                   action: str | None, decision: str | None, job_id: str | None) -> dict[str, Any]:
        params = (period['from'], period['to'])
        jobs: list[dict[str, Any]] = []
        sections: dict[str, Any] = {}
        now = int(time.time())
        with self.db.connect() as conn:
            conn.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
            for kind, table in (('ingestion', 'ingestion_jobs'), ('translation', 'translation_jobs')):
                names = columns(conn, table)
                counts: dict[str, int] = {}
                oldest = None
                if names:
                    counts = {r['status']: r['n'] for r in conn.execute(
                        f'SELECT status,COUNT(*) n FROM {table} WHERE created_at>=%s AND created_at<=%s GROUP BY status', params)}
                    oldest = conn.execute(f"SELECT MIN(created_at) FROM {table} WHERE status IN "
                                          "('queued','pending','waiting_ingestion','retry_wait') "
                                          "AND created_at>=%s AND created_at<=%s", params).fetchone()[0]
                    condition = ' AND id=%s' if job_id else ''
                    data = conn.execute(f'SELECT id,status,created_at,updated_at,error_code FROM {table} '
                                        f'WHERE created_at>=%s AND created_at<=%s{condition} '
                                        'ORDER BY updated_at DESC,id LIMIT %s',
                                        (*params, *([job_id] if job_id else []), offset + limit)).fetchall()
                    jobs.extend({**dict(row), 'kind': kind} for row in data)
                heartbeat = health(conn, kind, now)
                sections[kind] = {'counts': counts, 'oldest_queued_age_seconds': max(0, now - oldest) if oldest else None,
                                  'heartbeat': heartbeat,
                                  'heartbeat_message': {'unknown': 'Chưa có dữ liệu heartbeat worker độc lập.',
                                                        'alive': 'Worker có heartbeat mới.',
                                                        'stale': 'Heartbeat worker đã quá hạn.'}[heartbeat['status']]}
            op_names = columns(conn, 'ai_operations')
            simulated = 'o.is_simulated' if 'is_simulated' in op_names else '1'
            counts = {row['status']: row['n'] for row in conn.execute(
                'SELECT status,COUNT(*) n FROM ai_operations WHERE created_at>=%s AND created_at<=%s GROUP BY status', params)}
            samples = conn.execute(f'SELECT a.dispatched_at,a.finished_at,{simulated} AS is_simulated '
                                   'FROM ai_attempts a JOIN ai_operations o ON o.id=a.operation_id '
                                   'WHERE a.finished_at IS NOT NULL AND a.finished_at>=a.dispatched_at '
                                   'AND a.dispatched_at>=%s AND a.dispatched_at<=%s', params).fetchall()
            condition = ' AND id=%s' if job_id else ''
            data = conn.execute('SELECT id,status,created_at,updated_at,error_code FROM ai_operations '
                                f'WHERE created_at>=%s AND created_at<=%s{condition} ORDER BY updated_at DESC,id LIMIT %s',
                                (*params, *([job_id] if job_id else []), offset + limit)).fetchall()
            jobs.extend({**dict(row), 'kind': 'gateway'} for row in data)
            sections['gateway'] = {'counts': counts,
                'latency': _latency([(r['finished_at'] - r['dispatched_at']) * 1000 for r in samples if not r['is_simulated']]),
                'mock_latency': _latency([(r['finished_at'] - r['dispatched_at']) * 1000 for r in samples if r['is_simulated']]),
                'latency_window': period}
            clauses = ['created_at>=%s', 'created_at<=%s']
            args: list[Any] = list(params)
            for name, value in (('actor_user_id', actor_user_id), ('action', action), ('decision', decision)):
                if value is not None:
                    clauses.append(name + '=%s')
                    args.append(value)
            where = ' AND '.join(clauses)
            total = conn.execute(f'SELECT COUNT(*) FROM audit_logs WHERE {where}', args).fetchone()[0]
            logs = [dict(row) for row in conn.execute(
                f'SELECT id,actor_user_id,actor_role,action,resource,decision,reason,created_at FROM audit_logs WHERE {where} '
                'ORDER BY created_at DESC,id LIMIT %s OFFSET %s', (*args, limit, offset))]
            active = conn.execute("SELECT COUNT(*) FROM sessions s JOIN users u ON u.id=s.user_id WHERE "
                                  "s.revoked_at IS NULL AND s.expires_at>%s AND s.permission_version=u.permission_version "
                                  "AND u.status='active'", (now,)).fetchone()[0]
        jobs.sort(key=lambda row: (row['updated_at'], row['id']), reverse=True)
        return {'updated_at': now, 'window': period, **sections, 'jobs': jobs[offset:offset + limit],
                'limit': limit, 'offset': offset, 'job_filter': job_id,
                'access': {'logs': logs, 'total': total, 'limit': limit, 'offset': offset,
                           'label': 'Lịch sử sự kiện truy cập; không phải phiên hiện hoạt'},
                'sessions': {'active_count': active, 'label': 'Phiên hiện hoạt', 'measured_at': now}}

    def mlops(self, period: dict[str, Any], limit: int, offset: int) -> dict[str, Any]:
        with self.db.connect() as conn:
            rows = conn.execute('SELECT id,fixture_id,fixture_version,provider_mode,status,actual_json,checks_json,'
                                'model_id,prompt_version,created_at FROM mlops_evaluation_runs '
                                'WHERE created_at>=%s AND created_at<=%s ORDER BY created_at DESC,id LIMIT %s OFFSET %s',
                                (period['from'], period['to'], limit, offset)).fetchall()
            total = conn.execute('SELECT COUNT(*) FROM mlops_evaluation_runs WHERE created_at>=%s AND created_at<=%s',
                                 (period['from'], period['to'])).fetchone()[0]
        runs = [{**{key: row[key] for key in ('id', 'fixture_id', 'fixture_version', 'provider_mode', 'status',
                                             'model_id', 'prompt_version', 'created_at')},
                 'actual': json.loads(row['actual_json']), 'checks': json.loads(row['checks_json'])} for row in rows]
        mode = getattr(self.settings, 'ai_provider_mode', 'mock')
        configured_model = getattr(self.settings, 'ai_luna_model_id', '')
        verified = getattr(self.settings, 'ai_luna_model_verified', False)
        return {'updated_at': int(time.time()), 'window': period, 'limit': limit, 'offset': offset, 'total': total,
                'models': [{'id': spec.id, 'label': spec.label, 'mapping': spec.model, 'sub_bucket': spec.sub_bucket,
                            'provider_mode': mode, 'configured_model_id': configured_model if spec.id == 'lexora_ai' else None,
                            'availability': ('mock' if mode == 'mock' and spec.id == 'lexora_ai' else
                                             'configured_not_verified' if not verified else
                                             'verified_configuration') if spec.id == 'lexora_ai' else 'disabled',
                            'enabled_by_policy': spec.id == 'lexora_ai'} for spec in MODELS_BY_ID.values()],
                'prompt_versions': [{'version': PROMPT_VERSION, 'context': 'general',
                                     'source_language': 'en', 'target_language': 'vi'}],
                'evaluation_fixtures': [fixture_metadata()], 'evaluation_runs': runs,
                'configuration': {'automatic_model_switch': False, 'provider_mode': mode,
                                  'online_budget_tokens': getattr(self.settings, 'ai_online_budget_tokens', 0),
                                  'model_verified': verified, 'semantic_quality_score': None}}

    def run_evaluation(self, fixture_id: str, actor_id: str) -> dict[str, Any]:
        if fixture_id != FIXTURE_ID:
            raise HTTPException(404, detail={'code': 'FIXTURE_NOT_FOUND', 'message': 'Không có fixture này.'})
        actual, checks = evaluate_fixture()
        result = {'id': 'eval_' + uuid.uuid4().hex, 'fixture_id': FIXTURE_ID, 'fixture_version': FIXTURE_VERSION,
                  'provider_mode': 'mock', 'status': 'passed' if all(checks.values()) else 'failed',
                  'actual': actual, 'checks': checks, 'model_id': 'transport-fixture',
                  'prompt_version': PROMPT_VERSION, 'created_at': int(time.time())}
        with self.db.transaction() as conn:
            conn.execute('INSERT INTO mlops_evaluation_runs (id,fixture_id,fixture_version,provider_mode,status,'
                         'actual_json,checks_json,model_id,prompt_version,actor_user_id,created_at) '
                         'VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)',
                         (result['id'], FIXTURE_ID, FIXTURE_VERSION, 'mock', result['status'], json.dumps(actual),
                          json.dumps(checks), result['model_id'], PROMPT_VERSION, actor_id, result['created_at']))
        return result

    def configure_key(self, alias: str, enabled: bool, actor_id: str) -> dict[str, Any]:
        if alias not in KEY_ALIASES:
            raise HTTPException(400, detail={'code': 'KEY_ALIAS_NOT_ALLOWED', 'message': 'Alias không thuộc cấu hình máy chủ.'})
        with self.db.transaction() as conn:
            # Disabling is always permitted; enabling/switching requires a pre-provisioned alias.
            previous = resolve_key_reference(self.db, self.settings, conn=conn)
            import os
            if (enabled or alias != previous.alias) and not os.environ.get(KEY_ALIASES[alias], '').strip():
                raise HTTPException(409, detail={'code': 'KEY_NOT_CONFIGURED',
                                               'message': 'Alias chưa được cấp khóa trên máy chủ.'})
            conn.execute("INSERT INTO provider_key_controls (provider,active_alias,enabled,updated_at,updated_by) "
                         "VALUES ('luna',%s,%s,%s,%s) ON CONFLICT(provider) DO UPDATE SET active_alias=excluded.active_alias,"
                         'enabled=excluded.enabled,updated_at=excluded.updated_at,updated_by=excluded.updated_by',
                         (alias, int(enabled), int(time.time()), actor_id))
        return key_summary(self.db, self.settings)
