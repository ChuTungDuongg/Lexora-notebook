"""Central resource policy; decisions are never cached across requests."""
import time

from fastapi import HTTPException

MESSAGES = {
 "RESOURCE_NOT_FOUND": "Không tìm thấy tài nguyên yêu cầu.",
 "ACCESS_REVOKED": "Quyền truy cập tài nguyên này đã bị thu hồi hoặc hết hạn.",
 "RESOURCE_ACCESS_DENIED": "Vai trò quản trị/nhân viên không có quyền đọc tài liệu riêng tư của người dùng.",
}

def audit_denial(db, request, ctx, kind, resource_id, reason):
    db.log_audit(actor_user_id=ctx.user.id if ctx else None, actor_role=ctx.user.role if ctx else None,
                 action="library.authorize", resource=kind, decision="deny", reason=reason,
                 metadata={"request_id": request.state.request_id, "resource_type": kind, "resource_id": resource_id})

class LibraryPolicy:
    def __init__(self, repository):
        self.repo = repository

    def can_read(self, user, kind, row):
        if user.id == row['owner_id']:
            return True
        if user.role != 'user':
            return False
        return any(g['revoked_at'] is None and (g['expires_at'] is None or g['expires_at'] > int(time.time()))
                   for g in self.repo.grants(user.id, row['owner_id'], self.repo.lineage(kind, row)))

    def authorize(self, request, ctx, kind, resource_id, *, owner_only=False):
        row = self.repo.get(kind, resource_id)
        code, reason, status = 'RESOURCE_NOT_FOUND', 'RESOURCE_OWNERSHIP_MISMATCH', 404
        message = None
        if row:
            if row['owner_id'] == ctx.user.id:
                return row
            if ctx.user.role in ('admin','staff'):
                code = reason = 'RESOURCE_ACCESS_DENIED'
                status = 403
            elif self.can_read(ctx.user, kind, row):
                if not owner_only:
                    return row
                code = reason = 'RESOURCE_ACCESS_DENIED'
                status = 403
                message = 'Chỉ chủ sở hữu có quyền chỉnh sửa tài nguyên này.'
            elif self.repo.grants(ctx.user.id, row['owner_id'], self.repo.lineage(kind, row)):
                code = reason = 'ACCESS_REVOKED'
                status = 403
        audit_denial(self.repo.db, request, ctx, kind, resource_id, reason)
        raise HTTPException(status, detail={"code":code,"message":message or MESSAGES[code]})
