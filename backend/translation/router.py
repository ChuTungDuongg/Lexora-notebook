"""Authenticated, CSRF-protected translation API; reads never dispatch or bill."""

from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException

from backend.ai.repository import LedgerError
from backend.ai.router import authorize, http_error
from backend.ingestion.router import BoundedUploadParser, UploadTooLarge
from backend.ingestion.validation import PdfValidationError, validate_staged_pdf
from backend.library.storage import FileTooLargeError
from backend.security import AuthCtxDep, verify_csrf

from .service import configuration, estimate_pdf

translation_router = APIRouter(prefix="/api", tags=["translation"])


class TranslationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    model: str = "lexora"
    source_language: str = "en"
    target_language: str = "vi"
    context: str = "general"
    scope: Literal["full_document", "page", "selection"] = "full_document"
    page_number: int | None = Field(default=None, ge=1)
    block_ids: list[str] = Field(default_factory=list, max_length=500)
    confirmed: bool = False
    estimate_id: str | None = None


class TranslationEditSelector(BaseModel):
    model_config = ConfigDict(extra="forbid")
    job_id: str | None = Field(default=None, min_length=1, max_length=240)
    edit_revision: int | None = Field(default=None, ge=0, le=2_147_483_647, strict=True)


class TranslationEdit(TranslationEditSelector):
    target_text: str = Field(min_length=1, max_length=12_000)


@translation_router.get("/document-versions/{version_id}/translation")
def read(
    version_id: str, request: Request, ctx: AuthCtxDep, context: str | None = None, job_id: str | None = None
):
    return {**request.app.state.translation.read(ctx.user, version_id, context, job_id),
            "export_supported": True, "proofreading_supported": True}


@translation_router.patch(
    "/document-versions/{version_id}/translation/blocks/{block_id}", dependencies=[Depends(verify_csrf)]
)
def update_block(version_id: str, block_id: str, request: Request, ctx: AuthCtxDep, body: TranslationEdit):
    authorize(request, ctx, request.app.state.db)
    return request.app.state.translation.edit_block(
        ctx.user, version_id, block_id, body.job_id, body.edit_revision, body.target_text, request=request
    )


@translation_router.post(
    "/document-versions/{version_id}/translation/blocks/{block_id}/revert", dependencies=[Depends(verify_csrf)]
)
def restore_block(
    version_id: str, block_id: str, request: Request, ctx: AuthCtxDep, body: TranslationEditSelector | None = None,
):
    authorize(request, ctx, request.app.state.db)
    selection = body or TranslationEditSelector()
    return request.app.state.translation.edit_block(
        ctx.user, version_id, block_id, selection.job_id, selection.edit_revision, request=request
    )


@translation_router.get(
    "/document-versions/{version_id}/translation/export",
    responses={200: {"content": {"application/pdf": {}}}},
    response_class=Response,
)
def translation_export(
    version_id: str, request: Request, ctx: AuthCtxDep,
    format: Literal["vi", "bilingual"],
    job_id: Annotated[str | None, Query(min_length=1, max_length=240)] = None,
) -> Response:
    from .layout import export_pdf

    return export_pdf(request, ctx, version_id, job_id, paired=format == "bilingual")


@translation_router.get(
    "/document-versions/{version_id}/translation/pages/{page_number}",
    responses={200: {"content": {"image/png": {}}}},
    response_class=Response,
)
def translation_page(
    version_id: str,
    page_number: Annotated[int, Path(ge=1, le=2_147_483_647)],
    request: Request,
    ctx: AuthCtxDep,
    job_id: Annotated[str, Query(min_length=1, max_length=240)],
    width: Annotated[int, Query(ge=640, le=2400)] = 1600,
) -> Response:
    from .layout import translated_image

    return translated_image(request, ctx, version_id, job_id, page_number, width)


@translation_router.get("/document-versions/{version_id}/translation-estimate")
def estimate(
    version_id: str,
    request: Request,
    ctx: AuthCtxDep,
    scope: str = "full_document",
    page_number: int | None = None,
    block_ids: str = "",
    context: str = "general",
):
    return request.app.state.translation.estimate(
        ctx.user,
        version_id,
        scope=scope,
        context=context,
        page_number=page_number,
        block_ids=block_ids.split(",") if block_ids else [],
    )


@translation_router.post(
    "/document-versions/{version_id}/translation", dependencies=[Depends(verify_csrf)], status_code=202
)
def create(
    version_id: str,
    request: Request,
    ctx: AuthCtxDep,
    body: TranslationRequest,
    idempotency_key: Annotated[str, Header(alias="Idempotency-Key", min_length=1, max_length=240)],
):
    authorize(request, ctx, request.app.state.db)
    try:
        return request.app.state.translation.create(
            ctx.user, version_id, idempotency_key, **body.model_dump()
        )
    except LedgerError as exc:
        raise http_error(exc) from None


@translation_router.post("/translation-jobs/{job_id}/{action}", dependencies=[Depends(verify_csrf)])
def control(job_id: str, action: Literal["pause", "resume", "cancel"], request: Request, ctx: AuthCtxDep):
    authorize(request, ctx, request.app.state.db)
    return request.app.state.translation.control(ctx.user, job_id, action)


@translation_router.post("/translation-estimate", dependencies=[Depends(verify_csrf)])
async def preflight(request: Request, ctx: AuthCtxDep):
    authorize(request, ctx, request.app.state.db)
    service = request.app.state.ingestion
    parser = BoundedUploadParser(
        request.headers,
        request.stream(),
        max_files=1,
        max_fields=8,
        max_part_size=65536,
        upload_max_bytes=service.settings.upload_max_bytes,
    )
    try:
        form = await parser.parse()
    except MultiPartException as exc:
        large = isinstance(exc, UploadTooLarge)
        raise HTTPException(
            413 if large else 400,
            detail={
                "code": "FILE_TOO_LARGE" if large else "INVALID_MULTIPART",
                "message": "Tệp vượt giới hạn." if large else "Dữ liệu tải lên không hợp lệ.",
            },
        ) from None
    staged = None
    try:
        file = form.get("file")
        if not isinstance(file, UploadFile):
            from .service import reject

            reject("EMPTY_FILE", "Cần chọn PDF.", 400)

        def work():
            nonlocal staged
            staged = service.storage.stage_stream(
                iter(lambda: file.file.read(65536), b""), service.settings.upload_max_bytes
            )
            path = service.storage.staging_path(staged.staging_key)
            valid = validate_staged_pdf(
                path,
                file.filename,
                service.settings.upload_max_bytes,
                service.settings.upload_max_pages,
                file.content_type,
            )
            return estimate_pdf(path, valid.page_count, config), valid.content_hash

        config = configuration(context=form.get("translation_context", "general"))
        total, source = await run_in_threadpool(work)
        return await run_in_threadpool(
            request.app.state.translation.estimate_response, total, config, source, ctx.user.id
        )
    except (PdfValidationError, FileTooLargeError) as exc:
        raise HTTPException(exc.status_code, detail={"code": exc.code, "message": exc.message}) from None
    finally:
        if staged:
            service.storage.cleanup_staging(staged.staging_key)
        await form.close()
