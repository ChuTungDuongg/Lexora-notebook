"""PostgreSQL adapter: scoped predicates precede search, count and pagination."""
import json
import time

from .schemas import CitationResponse, DocumentResponse, NotebookResponse, ProgressResponse, VersionResponse

TABLES = {"notebook": "notebooks", "document": "documents", "document_version": "document_versions", "citation": "citations"}

def visibility(kind, alias="r", owned_only=False):
    owner = f"{alias}.owner_id = %(uid)s"
    if owned_only:
        return owner
    parents = [(kind, f"{alias}.id")]
    if kind == "document":
        parents.append(("notebook", f"{alias}.notebook_id"))
    matches = " OR ".join(f"(g.resource_type = '{k}' AND g.resource_id = {expr})" for k, expr in parents)
    return f"({owner} OR (%(role)s = 'user' AND EXISTS (SELECT 1 FROM resource_access_grants g WHERE g.owner_id = {alias}.owner_id AND g.grantee_user_id = %(uid)s AND g.permission = 'read' AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > %(now)s) AND ({matches}))))"

class LibraryRepository:
    def __init__(self, db):
        self.db = db

    def get(self, kind, resource_id):
        with self.db.connect() as conn:
            row = conn.execute(f"SELECT * FROM {TABLES[kind]} WHERE id = %s", (resource_id,)).fetchone()
            return dict(row) if row else None

    def lineage(self, kind, row):
        if kind == "notebook":
            return [(kind, row['id'])]
        if kind == "citation":
            version = self.get("document_version", row['document_version_id'])
            return self.lineage("document_version", version)
        if kind == "document_version":
            doc = self.get("document", row['document_id'])
            return [(kind, row['id']), *self.lineage("document", doc)]
        return [(kind, row['id']), ("notebook", row['notebook_id'])]

    def grants(self, uid, owner_id, lineage):
        terms = " OR ".join("(resource_type = %s AND resource_id = %s)" for _ in lineage)
        params = [uid, owner_id, *[v for pair in lineage for v in pair]]
        with self.db.connect() as conn:
            return [dict(r) for r in conn.execute(f"SELECT * FROM resource_access_grants WHERE grantee_user_id=%s AND owner_id=%s AND permission='read' AND ({terms})", params)]

    def listing(self, kind, user, q="", limit=50, offset=0, notebook_id=None, status=None, sort="updated_desc", owned_only=False):
        params = dict(uid=user.id, role=user.role, now=int(time.time()), q="%"+q.replace("!","!!").replace("%","!%").replace("_","!_")+"%", limit=limit, offset=offset)
        clauses = [visibility(kind, owned_only=owned_only), "(r.title ILIKE %(q)s ESCAPE '!'" + (" OR r.description ILIKE %(q)s ESCAPE '!'" if kind == "notebook" else " OR r.original_filename ILIKE %(q)s ESCAPE '!'") + ")"]
        if notebook_id is not None:
            clauses.append("r.notebook_id = %(notebook)s")
            params['notebook'] = notebook_id
        if status is not None:
            clauses.append("r.status = %(status)s")
            params['status'] = status
        where = " AND ".join(clauses)
        order = {"updated_desc":"r.updated_at DESC", "updated_asc":"r.updated_at ASC", "title_asc":"r.title ASC"}[sort]
        with self.db.connect() as conn:
            total = conn.execute(f"SELECT COUNT(*) FROM {TABLES[kind]} r WHERE {where}", params).fetchone()[0]
            rows = [dict(r) for r in conn.execute(f"SELECT r.* FROM {TABLES[kind]} r WHERE {where} ORDER BY {order}, r.id ASC LIMIT %(limit)s OFFSET %(offset)s", params)]
        return [self.public(kind, row) for row in rows], total

    def versions(self, document):
        with self.db.connect() as conn:
            return [dict(r) for r in conn.execute("SELECT * FROM document_versions WHERE owner_id=%s AND document_id=%s ORDER BY version_number DESC", (document['owner_id'], document['id']))]

    def progress(self, version):
        with self.db.connect() as conn:
            row = conn.execute("SELECT * FROM document_processing_progress WHERE owner_id=%s AND document_version_id=%s ORDER BY updated_at DESC,id LIMIT 1", (version['owner_id'], version['id'])).fetchone()
            job = conn.execute('SELECT * FROM ingestion_jobs WHERE owner_id=%s AND document_version_id=%s', (version['owner_id'],version['id'])).fetchone()
        if not row:
            return None
        data = dict(row)
        if job:
            data.update(job_id=job['id'],retryable=job['status']=='retry_wait' and job['attempts']<job['max_attempts'],error_code=job['error_code'],error_message=job['error_message'])
        return ProgressResponse.model_validate(data).model_dump()

    def citations(self, version):
        with self.db.connect() as conn:
            rows = [dict(r) for r in conn.execute("SELECT * FROM citations WHERE owner_id=%s AND document_version_id=%s ORDER BY page_number,id", (version['owner_id'],version['id']))]
        return [self.public("citation", r) for r in rows]

    def public(self, kind, row):
        data = dict(row)
        if kind == "notebook":
            with self.db.connect() as conn:
                summary = conn.execute(
                    """SELECT COUNT(*), COALESCE(SUM((
                           SELECT v.file_size FROM document_versions v
                           WHERE v.owner_id=d.owner_id AND v.document_id=d.id
                           ORDER BY v.version_number DESC LIMIT 1
                       )), 0)
                       FROM documents d WHERE d.owner_id=%s AND d.notebook_id=%s""",
                    (row['owner_id'], row['id']),
                ).fetchone()
                data['document_count'], data['total_file_size'] = summary
            data['is_sample_data'] = row['id'] in ('nb_minh_science','nb_minh_notes','nb_lan_econ')
            model = NotebookResponse
        elif kind == "document":
            versions = self.versions(row)
            latest = versions[0] if versions else None
            progress = self.progress(latest) if latest else None
            ready = next((v for v in versions if v['status']=='ready'),None)
            data.update(job_id=progress.get('job_id') if progress else None,
                        latest_ready_version=self.public('document_version',ready) if ready else None)
            data.update(
                version_count=len(versions),
                page_count=latest['page_count'] if latest else 0,
                progress_percent=progress['progress'] if progress else None,
                progress_status=progress['status'] if progress else None,
            )
            data.update(pages=latest['page_count'] if latest else 0, latest_version_id=latest['id'] if latest else None, latest_version_number=latest['version_number'] if latest else None, file_size=latest['file_size'] if latest else 0, is_sample_data=row['id'] in ('doc_minh_light_color','doc_lan_market_days'))
            model = DocumentResponse
        elif kind == "citation":
            version = self.get("document_version", row['document_version_id'])
            doc = self.get("document", version['document_id'])
            data.update(document_id=doc['id'], notebook_id=doc['notebook_id'], version_number=version['version_number'], bbox=json.loads(data['bbox_json']))
            model = CitationResponse
        else:
            model = VersionResponse
        return model.model_validate(data).model_dump()
