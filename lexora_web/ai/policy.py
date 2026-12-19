"""Authoritative online model and monthly plan policy."""
from dataclasses import dataclass
from datetime import datetime, timezone


@dataclass(frozen=True)
class PlanSpec:
    total: int
    pro: int
    ultra: int
    free_pdf_limit: int | None


@dataclass(frozen=True)
class ModelSpec:
    id: str
    label: str
    model: str
    sub_bucket: str | None = None


PLANS = {
    'free': PlanSpec(200_000, 0, 0, 3),
    'plus': PlanSpec(800_000, 0, 0, None),
    'pro': PlanSpec(2_000_000, 100_000, 0, None),
    'ultra': PlanSpec(10_000_000, 400_000, 100_000, None),
}
MODELS_BY_ID = {m.id: m for m in (
    ModelSpec('lexora_ai', 'Lexora AI', 'gpt-6-luna'),
    ModelSpec('lexora_ai_pro', 'Lexora AI Pro', 'gpt-6.1-terra', 'pro'),
    ModelSpec('lexora_ai_ultra', 'Lexora AI Ultra', 'gpt-6.2-sol', 'ultra'),
)}
MODELS_BY_LABEL = {m.label: m for m in MODELS_BY_ID.values()}


def plan_spec(plan_code: str) -> PlanSpec:
    return PLANS[plan_code]


def normalize_model_id(model: str) -> str:
    return MODELS_BY_LABEL[model].id if model in MODELS_BY_LABEL else model


def resolve_model_spec(model: str) -> ModelSpec:
    from .repository import LedgerError
    model = normalize_model_id(model)
    if model == 'vinai_offline':
        raise LedgerError(400, 'OFFLINE_MODEL_LOCAL_ONLY', 'VinAI chỉ chạy ngoại tuyến.')
    if model not in MODELS_BY_ID:
        raise LedgerError(400, 'MODEL_NOT_FOUND', 'Mô hình không hợp lệ.')
    return MODELS_BY_ID[model]


def next_billing_period_reset_ts(period: str) -> int:
    date = datetime.strptime(period, '%Y-%m')
    return int(datetime(date.year + (date.month == 12), date.month % 12 + 1, 1,
                        tzinfo=timezone.utc).timestamp())


def format_vi_int(n: int) -> str:
    return f'{n:,}'.replace(',', '.')


def build_quota_summary_vi(plan_tokens: int, settled: int, subsidized: int, available: int) -> str:
    text = f'Đã dùng {format_vi_int(settled)}/{format_vi_int(plan_tokens)} token. '
    if subsidized > 0:
        text += f'Lexora đã hỗ trợ {format_vi_int(subsidized)} token. '
    return text + f'Còn {format_vi_int(available)} token trong kỳ này.'
