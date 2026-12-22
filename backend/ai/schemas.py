"""Server-owned accounting fields never enter the create request."""
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid')


class CreateAiOperationRequest(StrictModel):
    operation_type: Literal['qa', 'translate']
    model: str = 'lexora_ai'
    document_version_id: str
    prompt: str = ''
    scope: str = 'document'
    client_source: Literal['web', 'desktop_sim'] = 'web'


class TokenBucketResponse(StrictModel):
    user_id: str
    billing_period: str
    bucket: Literal['total', 'pro', 'ultra']
    granted_tokens: int = Field(ge=0)
    settled_tokens: int = Field(ge=0)
    held_tokens: int = Field(ge=0)
    subsidized_tokens: int = Field(ge=0)
    updated_at: int


class UploadUsageResponse(StrictModel):
    used_uploads: int
    upload_limit: int | None
    remaining_uploads: int | None


class QuotaBucketResponse(StrictModel):
    granted: int
    used: int
    held: int
    available: int


class QuotaSummaryResponse(StrictModel):
    total: QuotaBucketResponse
    pro: QuotaBucketResponse
    ultra: QuotaBucketResponse
    lexora_subsidized: int
    user_id: str
    plan_code: str
    plan_active: bool
    billing_period: str
    reset_at: int
    buckets: dict[str, TokenBucketResponse]
    plan_tokens: int
    settled_tokens: int
    used_tokens: int
    held_tokens: int
    subsidized_tokens: int
    available_tokens: int
    upload_usage: UploadUsageResponse
    can_upload_new_pdf: bool
    can_use_ai: bool
    can_read_existing_pdfs: Literal[True] = True
    is_sample_data: Literal[False] = False
    status_summary_vi: str


class AiAttemptResponse(StrictModel):
    id: str
    operation_id: str
    attempt_number: int
    status: Literal['dispatched', 'unknown', 'settled', 'failed', 'cancelled']
    max_cumulative_tokens: int
    verified_tokens: int
    error_code: str | None = None
    dispatched_at: int
    finished_at: int | None = None


class AiOperationResponse(StrictModel):
    is_simulated: int = 1
    provider_input_tokens: int = 0
    provider_output_tokens: int = 0
    provider_reported_tokens: int = 0
    usage_overrun_tokens: int = 0
    id: str
    owner_id: str
    idempotency_key: str
    operation_type: Literal['qa', 'translate', 'vision_ocr', 'table_extraction', 'figure_understanding', 'chat']
    request_fingerprint: str
    billing_period: str
    plan_code: str
    model_id: str
    sub_bucket: Literal['pro', 'ultra'] | None
    document_id: str | None
    document_version_id: str | None
    scope: str
    client_source: str
    status: Literal['held', 'dispatched', 'unknown', 'settled', 'released']
    termination_reason: str | None = None
    estimated_tokens: int
    held_total_tokens: int
    held_sub_tokens: int
    actual_tokens: int
    plan_charged_tokens: int
    subsidized_tokens: int
    released_tokens: int
    subsidy_eligible: int
    result_text: str | None = None
    error_code: str | None = None
    error_message: str | None = None
    cancel_requested_at: int | None = None
    created_at: int
    updated_at: int
    attempts: list[AiAttemptResponse] = Field(default_factory=list)


class UsageHistoryResponse(StrictModel):
    operations: list[AiOperationResponse]
    total: int
    limit: int
    offset: int
    is_sample_data: Literal[False] = False


class DailyTokenUsage(StrictModel):
    date: date
    tokens: int = Field(ge=0)


class DailyUsageResponse(StrictModel):
    timezone: Literal["UTC"] = "UTC"
    days: list[DailyTokenUsage]


class LedgerReconcileResponse(StrictModel):
    user_id: str
    billing_period: str
    valid: bool
    buckets: dict[str, TokenBucketResponse]
