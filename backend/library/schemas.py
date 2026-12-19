"""Explicit public allowlists; storage locations are never response fields."""
from typing import Any

from pydantic import BaseModel, ConfigDict, Field, field_validator


class NotebookCreate(BaseModel):
    model_config = ConfigDict(extra="ignore")
    title: str = Field(min_length=1, max_length=240)
    description: str = Field(default="", max_length=10000)

    @field_validator("title")
    @classmethod
    def nonblank(cls, value):
        if value is None:
            return value
        if not value.strip():
            raise ValueError("Title must not be blank")
        return value.strip()

class NotebookPatch(NotebookCreate):
    title: str | None = Field(default=None, min_length=1, max_length=240)
    description: str | None = Field(default=None, max_length=10000)

class NotebookResponse(BaseModel):
    id: str
    owner_id: str
    title: str
    description: str
    status: str
    created_at: int
    updated_at: int
    document_count: int = 0
    total_file_size: int = 0
    is_sample_data: bool = False

class DocumentResponse(BaseModel):
    job_id: str | None = None
    latest_ready_version: dict[str, Any] | None = None
    id: str
    owner_id: str
    notebook_id: str
    title: str
    original_filename: str
    category: str
    status: str
    created_at: int
    updated_at: int
    pages: int = 0
    version_count: int = 0
    page_count: int = 0
    progress_percent: int | None = None
    progress_status: str | None = None
    latest_version_id: str | None = None
    latest_version_number: int | None = None
    file_size: int = 0
    is_sample_data: bool = False

class VersionResponse(BaseModel):
    id: str
    owner_id: str
    document_id: str
    version_number: int
    content_hash: str
    page_count: int
    file_size: int
    status: str
    created_at: int

class ProgressResponse(BaseModel):
    job_id: str | None = None
    retryable: bool = False
    error_code: str | None = None
    error_message: str | None = None
    id: str
    owner_id: str
    document_version_id: str
    stage: str
    status: str
    progress: int
    pages_processed: int
    total_pages: int
    updated_at: int

class CitationResponse(BaseModel):
    id: str
    owner_id: str
    document_id: str
    notebook_id: str
    document_version_id: str
    version_number: int
    page_number: int
    excerpt: str
    source_reference: str
    bbox: dict[str, Any] | list[Any]
    created_at: int

class GrantResponse(BaseModel):
    id: str
    resource_type: str
    resource_id: str
    owner_id: str
    grantee_user_id: str
    permission: str
    expires_at: int | None
    revoked_at: int | None
    created_at: int
    status: str = "active"
