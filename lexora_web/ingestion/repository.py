"""Durable ingestion repository. Every worker mutation is fenced under BEGIN IMMEDIATE."""
import json
import time
import uuid
from typing import Any


def _now(now):
    return int(time.time()) if now is None else now


def _id(prefix):
    return prefix + '_' + uuid.uuid4().hex


class IngestionRepository:
    def __init__(self, db):
        self.db = db

    @staticmethod
    def get_operation_in_tx(conn, owner_id, operation_key):
        row = conn.execute('SELECT * FROM upload_operations WHERE owner_id=? AND operation_key=?', (owner_id, operation_key)).fetchone()
        return dict(row) if row else None

    @staticmethod
    def get_dedup_in_tx(conn, owner_id, notebook_id, content_hash):
        row = conn.execute('SELECT * FROM notebook_content_dedup WHERE owner_id=? AND notebook_id=? AND content_hash=?', (owner_id, notebook_id, content_hash)).fetchone()
        return dict(row) if row else None

    @staticmethod
    def record_operation_in_tx(conn, operation):
        columns = ('id','owner_id','operation_key','notebook_id','request_fingerprint','content_hash',
                   'document_id','document_version_id','job_id','status','created_at','updated_at')
        conn.execute('INSERT INTO upload_operations('+','.join(columns)+') VALUES('+','.join('?' for _ in columns)+')',
                     tuple(operation[c] for c in columns))

    def get_job(self, job_id: str) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute('SELECT j.*,v.storage_key,v.document_id FROM ingestion_jobs j JOIN document_versions v ON v.id=j.document_version_id AND v.owner_id=j.owner_id WHERE j.id=?', (job_id,)).fetchone()
            return dict(row) if row else None

    def get_job_for_version(self, version_id: str) -> dict[str, Any] | None:
        with self.db.connect() as conn:
            row = conn.execute('SELECT * FROM ingestion_jobs WHERE document_version_id=?', (version_id,)).fetchone()
            return dict(row) if row else None

    @staticmethod
    def _fenced(conn, job_id, lease_token, now):
        row = conn.execute("SELECT * FROM ingestion_jobs WHERE id=? AND status='running' AND lease_token=? AND (lease_expires_at IS NULL OR lease_expires_at>?)", (job_id, lease_token, now)).fetchone()
        return dict(row) if row else None

    @staticmethod
    def _version_status(conn, job, status, now):
        conn.execute('UPDATE document_versions SET status=? WHERE owner_id=? AND id=?', (status, job['owner_id'], job['document_version_id']))
        # A prior ready revision stays readable when a newer revision is being processed or fails.
        conn.execute("""UPDATE documents SET status=?,updated_at=? WHERE owner_id=? AND id=(
                     SELECT document_id FROM document_versions WHERE id=? AND owner_id=?)
                     AND (?='ready' OR NOT EXISTS(SELECT 1 FROM document_versions v WHERE v.document_id=documents.id AND v.owner_id=documents.owner_id AND v.status='ready'))""",
                     (status, now, job['owner_id'], job['document_version_id'], job['owner_id'], status))

    @staticmethod
    def _progress(conn, job, status, stage, progress, completed, now):
        conn.execute('UPDATE document_processing_progress SET status=?,stage=?,progress=?,pages_processed=?,updated_at=? WHERE owner_id=? AND document_version_id=?',
                     (status, stage, progress, completed, now, job['owner_id'], job['document_version_id']))

    def claim_next_job(self, worker_id: str, lease_seconds: int, now: int | None = None) -> dict[str, Any] | None:
        ts = _now(now)
        with self.db.begin_immediate() as conn:
            eligible = "(status='queued' OR (status='retry_wait' AND (next_retry_at IS NULL OR next_retry_at<=?)) OR (status='running' AND lease_expires_at IS NOT NULL AND lease_expires_at<=?))"
            exhausted = conn.execute('SELECT * FROM ingestion_jobs WHERE '+eligible+' AND attempts>=max_attempts', (ts,ts)).fetchall()
            for row in exhausted:
                job = dict(row)
                conn.execute("UPDATE ingestion_jobs SET status='failed',stage='failed',error_code='MAX_ATTEMPTS_EXCEEDED',error_message='Đã hết số lần thử xử lý.',lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=? WHERE id=?", (ts,job['id']))
                self._version_status(conn, job, 'failed', ts)
                self._progress(conn,job,'failed','failed',min(99,job['completed_pages']*100//job['total_pages']),job['completed_pages'],ts)
            row = conn.execute('SELECT * FROM ingestion_jobs WHERE '+eligible+' AND attempts<max_attempts ORDER BY created_at,id LIMIT 1', (ts,ts)).fetchone()
            if not row:
                return None
            job = dict(row)
            recovered = job['status'] == 'running'
            conn.execute("UPDATE ingestion_jobs SET status='running',stage='extracting',attempts=attempts+1,lease_owner=?,lease_token=?,lease_expires_at=?,next_retry_at=NULL,error_code=NULL,error_message=NULL,updated_at=? WHERE id=?", (worker_id,_id('lease'),ts+max(1,lease_seconds),ts,job['id']))
            self._version_status(conn,job,'processing',ts)
            self._progress(conn,job,'running','extracting',min(99,job['completed_pages']*100//job['total_pages']),job['completed_pages'],ts)
            result = dict(conn.execute('SELECT j.*,v.storage_key,v.document_id FROM ingestion_jobs j JOIN document_versions v ON v.id=j.document_version_id AND v.owner_id=j.owner_id WHERE j.id=?',(job['id'],)).fetchone())
            result['was_recovered'] = recovered
            return result

    def renew_lease(self, job_id: str, lease_token: str, lease_seconds: int, now: int | None = None) -> bool:
        ts = _now(now)
        with self.db.begin_immediate() as conn:
            if not self._fenced(conn,job_id,lease_token,ts):
                return False
            conn.execute('UPDATE ingestion_jobs SET lease_expires_at=?,updated_at=? WHERE id=?',(ts+max(1,lease_seconds),ts,job_id))
            return True

    def completed_page_numbers(self, version_id: str) -> set[int]:
        with self.db.connect() as conn:
            return {r[0] for r in conn.execute("SELECT page_number FROM document_pages WHERE document_version_id=? AND extraction_status IN ('extracted','empty','needs_ocr')",(version_id,))}

    def commit_page_checkpoint(self, job_id: str, lease_token: str, owner_id: str, version_id: str, page_data: dict[str, Any], blocks: list[dict[str, Any]], total_pages: int, now: int | None = None) -> bool:
        ts = _now(now)
        with self.db.begin_immediate() as conn:
            job = self._fenced(conn,job_id,lease_token,ts)
            if not job or job['owner_id'] != owner_id or job['document_version_id'] != version_id:
                return False
            number = int(page_data['page_number'])
            if total_pages != job['total_pages'] or not 1 <= number <= total_pages:
                raise ValueError('Invalid checkpoint page range')
            if page_data['extraction_status'] == 'failed':
                raise ValueError('Failed extraction is not a completed checkpoint')
            existing = conn.execute('SELECT id FROM document_pages WHERE owner_id=? AND document_version_id=? AND page_number=?',(owner_id,version_id,number)).fetchone()
            if not existing:
                pid = _id('page')
                conn.execute('INSERT INTO document_pages(id,owner_id,document_version_id,page_number,width,height,rotation,extraction_status,block_count,engine_version,extracted_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
                             (pid,owner_id,version_id,number,page_data['width'],page_data['height'],page_data.get('rotation',0),page_data['extraction_status'],len(blocks),page_data.get('engine_version','songngu-layout-v2'),ts))
                for index, block in enumerate(blocks):
                    conn.execute('INSERT INTO document_blocks(id,owner_id,page_id,document_version_id,page_number,block_index,text,bbox_json,normalized_bbox_json,block_type,font_size,flags,angle) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                                 (_id('block'),owner_id,pid,version_id,number,block.get('block_index',index),block['text'],json.dumps(block.get('bbox',[])),json.dumps(block.get('normalized_bbox',[])),block.get('block_type','text'),block.get('font_size',0),block.get('flags',0),block.get('angle',0)))
            count = conn.execute("SELECT COUNT(*) FROM document_pages WHERE owner_id=? AND document_version_id=? AND extraction_status IN ('extracted','empty','needs_ocr')",(owner_id,version_id)).fetchone()[0]
            conn.execute("UPDATE ingestion_jobs SET completed_pages=?,stage='extracting',updated_at=? WHERE id=?",(count,ts,job_id))
            self._progress(conn,job,'running','extracting',min(99,int(count*100/total_pages)),count,ts)
            return True

    def finalize_job_completed(self, job_id: str, lease_token: str, version_id: str, now: int | None = None) -> bool:
        ts = _now(now)
        with self.db.begin_immediate() as conn:
            job = self._fenced(conn,job_id,lease_token,ts)
            if not job or job['document_version_id'] != version_id:
                return False
            count = conn.execute("SELECT COUNT(*) FROM document_pages WHERE owner_id=? AND document_version_id=? AND page_number BETWEEN 1 AND ? AND extraction_status IN ('extracted','empty','needs_ocr')",(job['owner_id'],version_id,job['total_pages'])).fetchone()[0]
            if count != job['total_pages']:
                return False
            conn.execute("UPDATE ingestion_jobs SET status='completed',stage='completed',completed_pages=?,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,next_retry_at=NULL,error_code=NULL,error_message=NULL,updated_at=? WHERE id=?",(count,ts,job_id))
            self._progress(conn,job,'completed','completed',100,count,ts)
            self._version_status(conn,job,'ready',ts)
            return True

    def fail_or_retry_job(self, job_id: str, lease_token: str, version_id: str, *, error_code: str, error_message: str, retryable: bool, retry_delay_seconds: int = 5, now: int | None = None) -> str | None:
        ts = _now(now)
        with self.db.begin_immediate() as conn:
            job = self._fenced(conn,job_id,lease_token,ts)
            if not job or job['document_version_id'] != version_id:
                return None
            status = 'retry_wait' if retryable and job['attempts'] < job['max_attempts'] else 'failed'
            conn.execute('UPDATE ingestion_jobs SET status=?,stage=?,error_code=?,error_message=?,next_retry_at=?,lease_owner=NULL,lease_token=NULL,lease_expires_at=NULL,updated_at=? WHERE id=?',
                         (status,status,error_code,error_message,ts+max(0,retry_delay_seconds) if status=='retry_wait' else None,ts,job_id))
            self._progress(conn,job,'queued' if status=='retry_wait' else 'failed',status,min(99,job['completed_pages']*100//job['total_pages']),job['completed_pages'],ts)
            if status == 'failed':
                self._version_status(conn,job,'failed',ts)
            return status

    def list_pages_with_blocks(self, owner_id: str, version_id: str) -> list[dict[str, Any]]:
        with self.db.connect() as conn:
            pages = [dict(r) for r in conn.execute('SELECT * FROM document_pages WHERE owner_id=? AND document_version_id=? ORDER BY page_number',(owner_id,version_id))]
            for page in pages:
                blocks = [dict(r) for r in conn.execute('SELECT * FROM document_blocks WHERE owner_id=? AND document_version_id=? AND page_id=? ORDER BY block_index',(owner_id,version_id,page['id']))]
                for block in blocks:
                    block['bbox'] = json.loads(block.pop('bbox_json'))
                    block['normalized_bbox'] = json.loads(block.pop('normalized_bbox_json'))
                page['blocks'] = blocks
            return pages
