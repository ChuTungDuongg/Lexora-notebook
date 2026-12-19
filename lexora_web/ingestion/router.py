"""Authenticated PDF upload and ingestion query API."""
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from lexora_web.library.router import authorize, missing
from lexora_web.security import AuthCtxDep, verify_csrf


class UploadTooLarge(MultiPartException):
    pass


class BoundedUploadParser(MultiPartParser):
    """Stop receiving oversized PDFs before temporary spooling can grow unbounded."""
    def __init__(self, *args, upload_max_bytes, **kwargs):
        super().__init__(*args, **kwargs)
        self.upload_max_bytes = upload_max_bytes
        self.file_bytes = 0

    def on_part_data(self, data, start, end):
        if self._current_part.file is not None:
            self.file_bytes += end-start
            if self.file_bytes > self.upload_max_bytes:
                raise UploadTooLarge('File size limit exceeded')
        super().on_part_data(data,start,end)


ingestion_router = APIRouter(prefix='/api',tags=['ingestion'])


@ingestion_router.post('/notebooks/{notebook_id}/documents',dependencies=[Depends(verify_csrf)])
async def upload_document(notebook_id: str, request: Request, ctx: AuthCtxDep):
    authorize(request,ctx,'notebook',notebook_id,owner_only=True)
    ingestion = request.app.state.ingestion
    async def bounded_chunks():
        async for chunk in request.stream():
            for offset in range(0,len(chunk),65536):
                yield chunk[offset:offset+65536]
    parser = BoundedUploadParser(request.headers,bounded_chunks(),max_files=1,max_fields=12,
                                 max_part_size=65536,upload_max_bytes=ingestion.settings.upload_max_bytes)
    try:
        form = await parser.parse()
    except MultiPartException as exc:
        large = isinstance(exc,UploadTooLarge)
        code = 'FILE_TOO_LARGE' if large else 'INVALID_MULTIPART'
        ingestion._audit(ctx.user,'ingestion.upload.rejected',notebook_id,code,True)
        raise HTTPException(413 if large else 400,detail={'code':code,'message':
                            'Tài liệu vượt quá dung lượng cho phép.' if large else 'Dữ liệu tải lên không hợp lệ.'}) from None
    try:
        uploaded = form.get('file')
        if not isinstance(uploaded,UploadFile):
            ingestion._audit(ctx.user,'ingestion.upload.rejected',notebook_id,'EMPTY_FILE',True)
            raise HTTPException(400,detail={'code':'EMPTY_FILE','message':'Tệp tải lên đang trống.'})
        operation_key = request.headers.get('Idempotency-Key') or form.get('operation_key')
        title = form.get('title')
        raw_auto = form.get('auto_translate')
        auto_translate = isinstance(raw_auto, str) and raw_auto.strip().lower() in {'1', 'true', 'yes'}
        if not isinstance(operation_key,str) or (title is not None and not isinstance(title,str)):
            raise HTTPException(400,detail={'code':'INVALID_OPERATION_KEY','message':'Cần khóa thao tác tải lên hợp lệ.'})
        def chunks():
            while chunk := uploaded.file.read(65536):
                yield chunk
        result = await run_in_threadpool(
            ingestion.upload, ctx.user, notebook_id, chunks(), uploaded.filename,
            operation_key, title, uploaded.content_type, auto_translate=auto_translate,
            translation_model=str(form.get('translation_model','lexora')),
            source_language=str(form.get('source_language','en')),
            target_language=str(form.get('target_language','vi')),
            translation_context=form.get('translation_context','general'),
            translation_estimate_id=form.get('translation_estimate_id'),
            translation_confirmed=str(form.get('translation_confirmed','false')).lower() in {'1','true','yes'},
        )
    finally:
        await form.close()
    return JSONResponse(result,status_code=200 if result['reused'] else 202)


@ingestion_router.get('/ingestion-jobs/{job_id}')
def ingestion_job(job_id: str, request: Request, ctx: AuthCtxDep):
    ingestion = request.app.state.ingestion
    job = ingestion.repo.get_job(job_id)
    if job is None:
        missing()
    authorize(request,ctx,'document_version',job['document_version_id'])
    return ingestion.public_job(job)


@ingestion_router.get('/document-versions/{version_id}/pages')
def extracted_pages(version_id: str, request: Request, ctx: AuthCtxDep):
    version = authorize(request,ctx,'document_version',version_id)
    pages = request.app.state.ingestion.repo.list_pages_with_blocks(version['owner_id'],version_id)
    return dict(document_version_id=version_id,page_count=len(pages),pages=pages)


@ingestion_router.get('/user/upload-usage')
def upload_usage(request: Request, ctx: AuthCtxDep):
    return request.app.state.ingestion.accounting.get_usage_summary(ctx.user)
