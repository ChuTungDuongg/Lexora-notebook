"""Independent worker process liveness; never inferred from queue activity."""
import logging
import threading
import time
from contextlib import contextmanager
from functools import wraps

log = logging.getLogger(__name__)


def with_heartbeat(function):
    @wraps(function)
    def run(self, *args, **kwargs):
        with self.heartbeat.running():
            return function(self, *args, **kwargs)
    return run


class WorkerHeartbeat:
    def __init__(self, db, worker_id, kind, interval=5):
        self.db, self.worker_id, self.kind = db, worker_id, kind
        self.interval = max(1, int(interval))
        self.last_write = 0.0

    def beat(self, *, now=None, force=False):
        monotonic = time.monotonic()
        if not force and monotonic - self.last_write < self.interval:
            return
        with self.db.connect() as conn:
            conn.execute(
                'INSERT INTO worker_heartbeats VALUES(%s,%s,%s,%s) ON CONFLICT(worker_id) '
                'DO UPDATE SET last_seen_at=excluded.last_seen_at,interval_seconds=excluded.interval_seconds',
                (self.worker_id, self.kind, int(time.time() if now is None else now), self.interval))
        self.last_write = monotonic

    @contextmanager
    def running(self):
        self.beat(force=True)
        stop = threading.Event()

        def pulse():
            while not stop.wait(self.interval):
                try:
                    self.beat(force=True)
                except Exception:
                    # A blocked/broken DB must eventually make health stale, never fake alive.
                    log.exception('Worker heartbeat write failed')

        thread = threading.Thread(target=pulse, name=f'heartbeat-{self.kind}', daemon=True)
        thread.start()
        try:
            yield
        finally:
            stop.set()
            thread.join(timeout=16)


def health(conn, kind, now):
    rows = conn.execute('SELECT * FROM worker_heartbeats WHERE kind=%s ORDER BY last_seen_at DESC',
                        (kind,)).fetchall()
    if not rows:
        return {'status': 'unknown', 'last_seen_at': None}
    instances = [dict(worker_id=r['worker_id'], last_seen_at=r['last_seen_at'],
                      interval_seconds=r['interval_seconds'], stale_after_seconds=3*r['interval_seconds'],
                      status='alive' if now-r['last_seen_at'] <= 3*r['interval_seconds'] else 'stale')
                 for r in rows]
    return dict(status='alive' if any(r['status'] == 'alive' for r in instances) else 'stale',
                last_seen_at=rows[0]['last_seen_at'], instances=instances)
