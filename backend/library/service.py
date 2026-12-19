"""Library use cases and deterministic fixtures restricted to dev/test."""
import hashlib
import time
import uuid
from pathlib import Path

from .policy import LibraryPolicy
from .repository import LibraryRepository


class LibraryService:
    def __init__(self, db, storage):
        self.repo = LibraryRepository(db)
        self.policy = LibraryPolicy(self.repo)
        self.storage = storage

    def create_notebook(self, user, body):
        now = int(time.time())
        resource_id = 'nb_' + uuid.uuid4().hex
        with self.repo.db.connect() as conn:
            conn.execute("INSERT INTO notebooks(id,owner_id,title,description,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,%s)", (resource_id,user.id,body.title,body.description,now,now))
        return self.repo.public('notebook', self.repo.get('notebook', resource_id))

    def patch_notebook(self, row, body):
        changes = body.model_dump(exclude_unset=True, exclude_none=True)
        if changes:
            with self.repo.db.connect() as conn:
                conn.execute("UPDATE notebooks SET " + ','.join(f"{key}=%s" for key in changes) + ",updated_at=%s WHERE owner_id=%s AND id=%s", (*changes.values(),int(time.time()),row['owner_id'],row['id']))
        return self.repo.public('notebook',self.repo.get('notebook',row['id']))

    def document_detail(self, user, doc):
        versions = self.repo.versions(doc)
        latest = versions[0] if versions else None
        notebook = self.repo.get('notebook',doc['notebook_id'])
        ready = next((v for v in versions if v['status']=='ready'),None)
        progress = self.repo.progress(latest) if latest else None
        return dict(job_id=progress.get('job_id') if progress else None,
                    latest_ready_version=self.repo.public('document_version',ready) if ready else None,
                    document=self.repo.public('document',doc),
                    notebook=self.repo.public('notebook',notebook) if self.policy.can_read(user,'notebook',notebook) else None,
                    versions=[self.repo.public('document_version',v) for v in versions],
                    latest_version=self.repo.public('document_version',latest) if latest else None,
                    latest_progress=self.repo.progress(latest) if latest else None,
                    citations=self.repo.citations(latest) if latest else [])


def seed_dev_fixtures(db, storage, settings):
    if settings.env not in ('development','test'):
        return
    now = int(time.time())
    root = Path(__file__).resolve().parents[2]
    notebooks = [
      ('nb_minh_science','usr_minh','Quang học & Vật lý ánh sáng','Tài liệu chuyên đề về quang phổ, lăng kính và bản chất ánh sáng.'),
      ('nb_minh_notes','usr_minh','Ghi chú thực hành thí nghiệm','Sổ ghi chú tổng hợp và tài liệu tham khảo cá nhân của Minh.'),
      ('nb_lan_econ','usr_lan','Kinh tế học & Thị trường','Tài liệu nghiên cứu doanh thu, chi phí và biên lợi nhuận chợ truyền thống.')]
    documents = [
      ('doc_minh_light_color','usr_minh','nb_minh_science','Light and Color','Light-and-Color.pdf','Khoa học'),
      ('doc_lan_market_days','usr_lan','nb_lan_econ','Market Days','Market-Days.pdf','Kinh tế')]
    fixtures = [
      ('ver_minh_light_v1','usr_minh','doc_minh_light_color',1,root/'sample.pdf',3,'prog_minh_light_v1',b''),
      ('ver_minh_light_v2','usr_minh','doc_minh_light_color',2,root/'sample.pdf',3,'prog_minh_light_v2',b'\n% lexora-revision-v2\n'),
      ('ver_lan_market_v1','usr_lan','doc_lan_market_days',1,root/'docs/samples/market-days.pdf',1,'prog_lan_market_v1',b'')]
    citations = [
      ('cit_minh_light_1','usr_minh','ver_minh_light_v1','Sunlight looks white. A glass prism can separate this light into a band of colors.','Light and Color · p.1 · Chapter 1'),
      ('cit_minh_light_2','usr_minh','ver_minh_light_v2','The colors range from red to violet. Together they form the visible spectrum.','Light and Color (v2) · p.1 · Chapter 1'),
      ('cit_lan_market_1','usr_lan','ver_lan_market_v1','What changed at a street market in April%s A vendor sold 120 baskets at the stall.','Market Days · p.1 · Field Notes')]
    with db.connect() as conn:
        conn.execute("INSERT INTO users(id,issuer,subject,email,display_name,role,status,plan_code,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,'user','active','pro',%s,%s) ON CONFLICT(id) DO NOTHING", ('usr_lan',settings.oidc_issuer or 'https://dev-idp.lexora.local','dev-sub-user-lan','lan.vo@lexora.local','Võ Lan (Nghiên cứu sinh)',now,now))
        for row in notebooks:
            conn.execute("INSERT INTO notebooks(id,owner_id,title,description,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,%s) ON CONFLICT(id) DO NOTHING",(*row,now,now))
        for row in documents:
            conn.execute("INSERT INTO documents(id,owner_id,notebook_id,title,original_filename,category,created_at,updated_at) VALUES(%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(id) DO NOTHING",(*row,now,now))
        for vid,owner,doc,number,source,pages,pid,suffix in fixtures:
            key = f'owners/{owner}/docs/{doc}/v{number}/source.pdf'
            data = source.read_bytes() + suffix
            # Re-seeding never resets existing version metadata or grants.
            if not conn.execute('SELECT 1 FROM document_versions WHERE id=%s',(vid,)).fetchone():
                storage.write(key,data)
                conn.execute("INSERT INTO document_versions(id,owner_id,document_id,version_number,content_hash,storage_key,page_count,file_size,created_at) VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s)", (vid,owner,doc,number,hashlib.sha256(data).hexdigest(),key,pages,len(data),now))
            conn.execute("INSERT INTO document_processing_progress(id,owner_id,document_version_id,stage,status,progress,pages_processed,total_pages,updated_at) VALUES(%s,%s,%s,'completed','completed',100,%s,%s,%s) ON CONFLICT(id) DO NOTHING", (pid,owner,vid,pages,pages,now))
        for row in citations:
            conn.execute("INSERT INTO citations(id,owner_id,document_version_id,page_number,excerpt,source_reference,created_at) VALUES(%s,%s,%s,1,%s,%s,%s) ON CONFLICT(id) DO NOTHING",(*row,now))


def telemetry(db):
    now = int(time.time())
    with db.connect() as conn:
        result = {key:conn.execute('SELECT COUNT(*) FROM '+table).fetchone()[0] for key,table in [('total_users','users'),('total_notebooks','notebooks'),('total_documents','documents'),('total_versions','document_versions'),('total_releases','desktop_releases'),('audit_total','audit_logs')]}
        result['active_users'] = conn.execute("SELECT COUNT(*) FROM users WHERE status='active'").fetchone()[0]
        result['active_staff_grants'] = conn.execute('SELECT COUNT(*) FROM staff_grants WHERE revoked_at IS NULL AND expires_at>%s',(now,)).fetchone()[0]
        result['audit_denials'] = conn.execute("SELECT COUNT(*) FROM audit_logs WHERE decision='deny'").fetchone()[0]
        result['recent_denials'] = [dict(r) for r in conn.execute("SELECT id,actor_user_id,actor_role,action,decision,reason,created_at FROM audit_logs WHERE decision='deny' ORDER BY created_at DESC,created_seq DESC LIMIT 10")]
    return result
