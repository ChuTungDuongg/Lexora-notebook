"""Immutable persistence records (never serialize a version directly to HTTP)."""
from dataclasses import dataclass


@dataclass(frozen=True)
class Notebook:
    id: str
    owner_id: str
    title: str
    description: str
    status: str
    created_at: int
    updated_at: int

@dataclass(frozen=True)
class Document:
    id: str
    owner_id: str
    notebook_id: str
    title: str
    original_filename: str
    category: str
    status: str
    created_at: int
    updated_at: int

@dataclass(frozen=True)
class DocumentVersion:
    id: str
    owner_id: str
    document_id: str
    version_number: int
    content_hash: str
    storage_key: str
    page_count: int
    file_size: int
    status: str
    created_at: int

@dataclass(frozen=True)
class ProcessingProgress:
    id: str
    owner_id: str
    document_version_id: str
    stage: str
    status: str
    progress: int
    pages_processed: int
    total_pages: int
    updated_at: int

@dataclass(frozen=True)
class Citation:
    id: str
    owner_id: str
    document_version_id: str
    page_number: int
    excerpt: str
    source_reference: str
    bbox_json: str
    created_at: int

@dataclass(frozen=True)
class ResourceAccessGrant:
    id: str
    resource_type: str
    resource_id: str
    owner_id: str
    grantee_user_id: str
    permission: str
    expires_at: int | None
    revoked_at: int | None
    created_at: int
