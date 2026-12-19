"""Public ingestion response allowlists."""
from pydantic import BaseModel


class UploadResponse(BaseModel):
    operation_id: str
    document_id: str
    version_id: str
    job_id: str
    notebook_id: str
    title: str
    original_filename: str
    status: str
    stage: str
    page_count: int
    pages_processed: int
    file_size: int
    progress: int
    reused: bool


class JobResponse(BaseModel):
    job_id: str
    version_id: str
    document_id: str
    pages_processed: int
    id: str
    owner_id: str
    document_version_id: str
    status: str
    stage: str
    total_pages: int
    completed_pages: int
    attempts: int
    max_attempts: int
    error_code: str | None = None
    error_message: str | None = None
    retryable: bool = False
    progress: int
    created_at: int
    updated_at: int
