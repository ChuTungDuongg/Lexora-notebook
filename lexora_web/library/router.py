"""HTTP boundary for private libraries; authorization precedes storage access."""
import time
from typing import Annotated, Literal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse

from lexora_web.security import AuthCtxDep, AuthenticatedContext, DbDep, require_roles, verify_csrf

from .policy import MESSAGES
from .schemas import (
    CitationResponse,
    GrantResponse,
    NotebookCreate,
    NotebookPatch,
    NotebookResponse,
    ProgressResponse,
    VersionResponse,
)
from .storage import InvalidRange, byte_range

library_router = APIRouter(prefix="/api", tags=["library"])
AdminDep = Annotated[AuthenticatedContext, Depends(require_roles("admin"))]
Limit = Annotated[int, Query(ge=1, le=200)]
Offset = Annotated[int, Query(ge=0)]
Search = Annotated[str, Query(max_length=240)]

def service(request):
    return request.app.state.library

def authorize(request, ctx, kind, resource_id, owner_only=False):
    return service(request).policy.authorize(request,ctx,kind,resource_id,owner_only=owner_only)

def missing():
    raise HTTPException(404,detail={"code":"RESOURCE_NOT_FOUND","message":MESSAGES['RESOURCE_NOT_FOUND']})

def grant_summary(row, now):
    data = dict(row)
    data['status'] = (
        'revoked' if row['revoked_at'] is not None
        else 'expired' if row['expires_at'] is not None and row['expires_at'] <= now
        else 'active'
    )
    return GrantResponse.model_validate(data).model_dump()

@library_router.get('/notebooks')
def notebooks(request: Request, ctx: AuthCtxDep, q: Search = '', limit: Limit = 50, offset: Offset = 0, sort: Literal['updated_desc','updated_asc','title_asc'] = 'updated_desc'):
    rows,total = service(request).repo.listing('notebook',ctx.user,q,limit,offset,sort=sort)
    return dict(notebooks=rows,total=total,limit=limit,offset=offset)

@library_router.post('/notebooks', status_code=201, response_model=NotebookResponse, dependencies=[Depends(verify_csrf)])
def create_notebook(request: Request, ctx: AuthCtxDep, body: NotebookCreate):
    return service(request).create_notebook(ctx.user,body)

@library_router.patch('/notebooks/{notebook_id}', response_model=NotebookResponse, dependencies=[Depends(verify_csrf)])
def patch_notebook(notebook_id: str, request: Request, ctx: AuthCtxDep, body: NotebookPatch):
    row = authorize(request,ctx,'notebook',notebook_id,owner_only=True)
    return service(request).patch_notebook(row,body)

@library_router.get('/notebooks/{notebook_id}', response_model=NotebookResponse)
def notebook(notebook_id: str, request: Request, ctx: AuthCtxDep):
    return service(request).repo.public('notebook',authorize(request,ctx,'notebook',notebook_id))

@library_router.get('/notebooks/{notebook_id}/documents')
def notebook_documents(notebook_id: str, request: Request, ctx: AuthCtxDep, q: Search = '', status: Literal['pending','processing','ready','failed','archived'] | None = None, limit: Limit = 50, offset: Offset = 0):
    notebook = authorize(request,ctx,'notebook',notebook_id)
    repo = service(request).repo
    rows,total = repo.listing('document',ctx.user,q,limit,offset,notebook_id=notebook_id,status=status)
    return dict(notebook=repo.public('notebook',notebook),documents=rows,total=total,limit=limit,offset=offset)

@library_router.get('/documents')
def documents(request: Request, ctx: AuthCtxDep, q: Search = '', notebook_id: str | None = None, limit: Limit = 50, offset: Offset = 0):
    if notebook_id:
        authorize(request,ctx,'notebook',notebook_id)
    rows,total = service(request).repo.listing('document',ctx.user,q,limit,offset,notebook_id=notebook_id)
    return dict(documents=rows,total=total,limit=limit,offset=offset)

@library_router.get('/documents/{document_id}')
def document(document_id: str, request: Request, ctx: AuthCtxDep):
    return service(request).document_detail(ctx.user,authorize(request,ctx,'document',document_id))

@library_router.get('/documents/{document_id}/versions')
def versions(document_id: str, request: Request, ctx: AuthCtxDep):
    doc = authorize(request,ctx,'document',document_id)
    repo = service(request).repo
    return dict(document_id=document_id,versions=[repo.public('document_version',v) for v in repo.versions(doc)])

@library_router.get('/document-versions/{version_id}', response_model=VersionResponse)
def version(version_id: str, request: Request, ctx: AuthCtxDep):
    return service(request).repo.public('document_version',authorize(request,ctx,'document_version',version_id))

@library_router.get('/document-versions/{version_id}/content')
def content(version_id: str, request: Request, ctx: AuthCtxDep, download: Literal['0','1'] = '0'):
    row = authorize(request,ctx,'document_version',version_id)
    store = service(request).storage
    try:
        size = store.size(row['storage_key'])
    except (OSError,ValueError):
        missing()
    headers = {'Cache-Control':'no-store, private','Accept-Ranges':'bytes'}
    try:
        start,end,partial = byte_range(request.headers.get('range'),size)
    except (InvalidRange,ValueError):
        raise HTTPException(416, detail={'code':'INVALID_RANGE','message':'Requested range is not satisfiable.'},headers={**headers,'Content-Range':f'bytes */{size}'}) from None
    headers['Content-Length'] = str(max(0,end-start+1))
    if partial:
        headers['Content-Range'] = f'bytes {start}-{end}/{size}'
    doc = service(request).repo.get('document',row['document_id'])
    # RFC 5987 encoding prevents filename header injection.
    disposition = 'attachment' if download == '1' else 'inline'
    headers['Content-Disposition'] = f"{disposition}; filename*=UTF-8''{quote(doc['original_filename'],safe='')}"
    return StreamingResponse(store.read_range(row['storage_key'],start,end), status_code=206 if partial else 200, media_type='application/pdf', headers=headers)

@library_router.get('/document-versions/{version_id}/progress', response_model=ProgressResponse)
def progress(version_id: str, request: Request, ctx: AuthCtxDep):
    row = authorize(request,ctx,'document_version',version_id)
    result = service(request).repo.progress(row)
    if result is None:
        missing()
    return result

@library_router.get('/document-versions/{version_id}/citations')
def citations(version_id: str, request: Request, ctx: AuthCtxDep):
    row = authorize(request,ctx,'document_version',version_id)
    return dict(document_version_id=version_id,citations=service(request).repo.citations(row))

@library_router.get('/citations/{citation_id}', response_model=CitationResponse)
def citation(citation_id: str, request: Request, ctx: AuthCtxDep):
    return service(request).repo.public('citation',authorize(request,ctx,'citation',citation_id))

@library_router.get('/admin/resource-grants')
def resource_grants(ctx: AdminDep, db: DbDep):
    with db.connect() as conn:
        rows = conn.execute('SELECT * FROM resource_access_grants ORDER BY created_at DESC,id').fetchall()
    now = int(time.time())
    return {'grants':[grant_summary(r, now) for r in rows]}

@library_router.post('/admin/resource-grants/{grant_id}/revoke', dependencies=[Depends(verify_csrf)], response_model=GrantResponse)
def revoke_grant(grant_id: str, request: Request, ctx: AdminDep, db: DbDep):
    with db.connect() as conn:
        conn.execute('UPDATE resource_access_grants SET revoked_at=COALESCE(revoked_at,%s) WHERE id=%s',(int(time.time()),grant_id))
        row = conn.execute('SELECT * FROM resource_access_grants WHERE id=%s',(grant_id,)).fetchone()
    if row is None:
        missing()
    db.log_audit(actor_user_id=ctx.user.id,actor_role=ctx.user.role,action='admin.resource_grant.revoke',resource='resource_access_grant',decision='allow',reason='admin.resource_grant.revoke',metadata={'request_id':request.state.request_id,'resource_type':row['resource_type'],'resource_id':row['resource_id'],'grant_id':row['id']})
    return grant_summary(row, int(time.time()))

@library_router.post('/admin/users/{user_id}/revoke-sessions', dependencies=[Depends(verify_csrf)])
def revoke_sessions(user_id: str, request: Request, ctx: AdminDep, db: DbDep):
    with db.connect() as conn:
        if not conn.execute('SELECT 1 FROM users WHERE id=%s',(user_id,)).fetchone():
            missing()
        conn.execute('UPDATE users SET permission_version=permission_version+1,updated_at=%s WHERE id=%s',(int(time.time()),user_id))
        count = conn.execute('UPDATE sessions SET revoked_at=%s WHERE user_id=%s AND revoked_at IS NULL',(int(time.time()),user_id)).rowcount
        version = conn.execute('SELECT permission_version FROM users WHERE id=%s',(user_id,)).fetchone()[0]
    db.log_audit(actor_user_id=ctx.user.id,actor_role=ctx.user.role,action='admin.user.revoke_sessions',resource='user',decision='allow',reason='admin.user.revoke_sessions',metadata={'request_id':request.state.request_id,'resource_type':'user','resource_id':user_id})
    return {'user_id':user_id,'permission_version':version,'revoked_sessions':count}
