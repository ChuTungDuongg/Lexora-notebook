"""No external requests. The only non-mock transport here is an in-process fixture."""

import json
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from decimal import Decimal
from pathlib import Path

import pymupdf as pdf
import pytest
import test_day06_translation as fixtures
from test_day04_ingestion_backend import login
from test_day08_retrieval import add, search

from backend.vision.pages import proposals, render
from backend.vision.provider import Outcome, Usage, VisionProvider, parse
from backend.vision.service import Vision

app = fixtures.app
client = fixtures.client


def scan(watermark=False, mixed=False):
    with pdf.open("docs/samples/market-days.pdf") as source, pdf.open() as doc:
        page = doc.new_page()
        page.insert_image(page.rect, pixmap=source[0].get_pixmap())
        if watermark:
            page.insert_text((40, 55), "COPY")
        if mixed:
            doc.new_page().insert_text((40, 55), "Original accessible sentence.")
            doc.new_page()
        return doc.tobytes()


def configure(client, **settings):
    s = client.app.state.vision
    s.settings = replace(client.app.state.settings, vision_enabled=True, **settings)
    s.provider = VisionProvider(s.db, s.settings, transport=lambda *_: pytest.fail("unexpected transport"))
    return s


def prepare(client, auto=False):
    h = login(client)
    v = add(client, h, scan(True), auto=auto)
    url = f"/api/document-versions/{v}/vision"
    region = client.get(url).json()["regions"][0]
    assert region["purpose"] == "vision_ocr"
    payload = {"region_id": region["region_id"]}
    quote = client.post(url + "-estimate", headers=h, json=payload).json()
    body = dict(payload, estimate_id=quote["estimate_id"], confirmed=True)
    return url, {**h, "Idempotency-Key": "vision-1"}, body, quote


def test_native_grid_and_scan(client):
    service = configure(client)
    h = login(client)
    market = add(client, h, Path("docs/samples/market-days.pdf").read_bytes())
    assert not client.get(f"/api/document-versions/{market}/vision").json()["regions"]
    with pdf.open() as doc:
        page = doc.new_page(width=710, height=620)
        for i, row in enumerate([["Station", "Temperature C"], ["North", "43"], ["South", "42"]]):
            for x, word in zip((110, 435), row, strict=True):
                page.insert_text((x, 160 + 54 * i), word, fontsize=15, fontname="hebo" if not i else "helv")
        page.insert_text((440, 560), "99")
        other = add(client, h, doc.tobytes(), "other")
    assert (
        search(client, h, "North", [other]).json()["results"][0]["excerpt"]
        == "North | Station | Temperature C | 43"
    )
    v = add(client, h, scan(True, True), "mixed")
    assert search(client, h, "accessible", [v]).json()["results"][0]["page_number"] == 2
    with service.db.connect() as c:
        assert [
            r[0]
            for r in c.execute(
                "select extraction_status from document_pages where document_version_id=%s order by page_number",
                (v,),
            )
        ] == ["needs_ocr", "extracted", "empty"]
        assert not c.execute("select 1 from ai_operations").fetchone()


def test_crop_and_rotation():
    with pdf.open("sample.pdf") as src, pdf.open() as doc:
        p = doc.new_page()
        p.insert_text((20, 38), "Figure 6. Observation of the colour of the warm objects.")
        img = src[0].get_pixmap()
        p.insert_image((20, 50, 360, 420), pixmap=img)
        assert not proposals(p)
        p.set_rotation(90)
        region = proposals(p, figures=True)[0]
        assert region["purpose"] == "figure_understanding" and region["precision"] == "region"
        assert region["crop_rect"][0] > 0.48 and render(p, region).startswith(b"\x89PNG")
        p.set_rotation(0)
        p.insert_text((80, 48), "Table 2")
        table = proposals(p, figures=True)
        assert len(table) == 1 and table[0]["purpose"] == "table_extraction"


def test_estimate_consent_disabled_and_quota(client):
    s = client.app.state.vision
    url, h, body, q = prepare(client, True)
    assert not q["available"] and q["estimated_tokens"] is None
    assert client.post(url + "-jobs", headers=h, json=body).status_code == 503
    assert client.post(url + "-jobs", headers=h, json=dict(body, confirmed=False)).status_code == 422
    assert client.post(url + "-jobs", headers=h, json=dict(body, cost=0)).status_code == 422
    configure(client)
    assert client.post(url + "-jobs", headers=h, json=body).status_code == 409
    with s.db.connect() as c:
        assert not c.execute("select 1 from ai_operations").fetchone()
    period = client.get("/api/user/quota").json()["billing_period"]
    s.repo.set_bucket_grant_for_test("usr_minh", period, "total", 10)
    q = client.post(url + "-estimate", headers=h, json=dict(region_id=body["region_id"])).json()
    assert (
        client.post(url + "-jobs", headers=h, json=dict(body, estimate_id=q["estimate_id"])).status_code
        == 429
    )
    with s.db.connect() as c:
        assert not c.execute("select 1 from ai_attempts").fetchone()
    configure(client, ai_provider_mode="luna", ai_luna_model_id="gpt-6-luna")
    assert not client.get(url).json()["available"]


def test_single_charge_cache_and_finops(client, monkeypatch):
    s = configure(client)
    monkeypatch.setattr("backend.vision.service.estimate", lambda *_: 1200)
    period = client.get("/api/health").status_code
    assert period == 200
    url, h, body, q = prepare(client)
    period = client.get("/api/user/quota").json()["billing_period"]
    s.repo.set_bucket_grant_for_test("usr_minh", period, "total", 10000)
    assert client.get("/api/user/quota").json()["available_tokens"] == 10000

    def post(key):
        return client.post(url + "-jobs", headers={**h, "Idempotency-Key": key}, json=body).json()

    with ThreadPoolExecutor(3) as pool:
        jobs = list(pool.map(post, ["k", "k", "different"]))
    assert len({j["id"] for j in jobs}) == 1
    job = post("k")
    assert (
        q["estimated_tokens"] == 1200 and job["released_tokens"] == 300 and job["plan_charged_tokens"] == 900
    )
    assert job["status"] == "needs_review" and client.get(url).json()["regions"][0]["cached"]
    assert (
        client.post(url + "-estimate", headers=h, json={"region_id": body["region_id"]}).json()[
            "estimated_tokens"
        ]
        == 0
    )
    assert client.get("/api/user/quota").json()["available_tokens"] == 9100
    assert s.repo.verify_ledger_invariants("usr_minh", period)["valid"]
    assert client.get("/api/user/usage").json()["operations"][0]["operation_type"] == "vision_ocr"
    assert (
        client.post(
            url + "-jobs", headers={**h, "Idempotency-Key": "k"}, json=dict(body, region_id="2-" + "a" * 48)
        ).status_code
        == 409
    )
    assert (
        client.post(
            "/api/vision-jobs/" + job["id"] + "/review", headers=h, json={"confirmed": True}
        ).status_code
        == 409
    )
    assert not search(client, h, "phỏng").json()["results"]
    login(client, "usr_lan")
    assert client.get("/api/vision-jobs/" + job["id"]).status_code == 404
    assert client.get(url).status_code == 403
    login(client, "usr_an_admin")
    report = client.get("/api/admin/finops").json()
    row = report["service_breakdown"][0]
    assert row["service"] == "vision_ocr" and row["is_simulated"] and row["estimated_cost"] is None
    assert (
        row["page_count"],
        row["region_count"],
        row["operation_count"],
        row["call_count"],
        row["cache_hits"],
    ) == (1, 1, 1, 1, 1)
    assert (row["provider_input_tokens"], row["provider_output_tokens"], row["user_charged_tokens"]) == (
        700,
        200,
        900,
    )
    assert "Mô phỏng" not in str(report) and job["document_version_id"] not in str(report)


def test_unknown_restart_late_event(client, monkeypatch):
    s = configure(client)
    url, h, body, _ = prepare(client)

    def timeout(*_):
        raise TimeoutError

    monkeypatch.setattr(s.provider, "extract", timeout)
    job = client.post(url + "-jobs", headers=h, json=body).json()
    assert job["status"] == "unknown" and job["held_tokens"] > 0
    fresh = Vision(s.gateway, s.storage)
    assert fresh.recover() == 0
    assert client.post(url + "-jobs", headers=h, json=body).json()["id"] == job["id"]
    with s.db.connect() as c:
        attempt = c.execute("select id from ai_attempts").fetchone()[0]
    for _ in range(2):
        fresh.finish(job["id"], attempt, Outcome(Usage(700, 200, 120, 500), "bad response"))
    assert client.get("/api/vision-jobs/" + job["id"]).json()["status"] == "failed"
    with s.db.connect() as c:
        assert c.execute("select count(*) from ai_usage_events").fetchone()[0] == 1
        assert c.execute("select plan_charged_tokens from ai_operations").fetchone()[0] == 900


@pytest.mark.parametrize("stage", ["before", "during", "cancel"])
def test_revocation(client, monkeypatch, stage):
    s = configure(client)
    url, h, body, _ = prepare(client)

    def suspend():
        with s.db.connect() as c:
            c.execute("update users set status='suspended' where id='usr_minh'")

    original = s.dispatch
    if stage == "before":

        def stop(*args):
            suspend()
            original(*args)

        monkeypatch.setattr(s, "dispatch", stop)

    def transport(job, image):
        if stage == "cancel":
            s.repo.cancel_operation(job["owner_id"], job["operation_id"])
        else:
            suspend()
        return Outcome(
            Usage(22, 8),
            json.dumps(dict(region_id=job["region_id"], text="private", description="", uncertain=False)),
        )

    monkeypatch.setattr(s.provider, "extract", transport)
    res = client.post(url + "-jobs", headers=h, json=body)
    assert "private" not in res.text
    assert res.status_code == {"before": 403, "during": 403, "cancel": 200}[stage]
    with s.db.connect() as c:
        row = c.execute("select status,plan_charged_tokens from ai_operations").fetchone()
        assert tuple(row) == (("released", 0) if stage == "before" else ("settled", 30))
        assert c.execute("select count(*) from ai_attempts").fetchone()[0] == int(stage != "before")


def test_fixture_review_reuse_translation_and_price(client, monkeypatch):
    monkeypatch.setenv("LEXORA_SERVER_LUNA_API_KEY", "fixture-no-network")
    s = configure(
        client,
        ai_provider_mode="luna",
        ai_luna_model_verified=True,
        ai_luna_model_id="gpt-6-luna",
        vision_patch_multiplier=1,
        ai_online_budget_tokens=20000,
    )
    url, h, body, q = prepare(client)
    assert q["available"]
    calls = []

    def fake(key, raw, attempt):
        req = json.loads(raw)
        calls.append(attempt)
        assert not req["store"] and req["input"][0]["content"][1]["image_url"].startswith(
            "data:image/png;base64,"
        )
        out = json.dumps(
            dict(region_id=body["region_id"], text="Approved transcript.", description="", uncertain=False)
        )
        return 200, json.dumps(
            dict(
                model="gpt-6-luna",
                status="completed",
                usage=dict(
                    input_tokens=700,
                    output_tokens=200,
                    total_tokens=900,
                    input_tokens_details=dict(cached_tokens=100, image_tokens=400),
                ),
                output=[dict(type="message", content=[dict(type="output_text", text=out)])],
            )
        ).encode()

    s.provider.transport = fake
    job = client.post(url + "-jobs", headers=h, json=body).json()
    assert job["status"] == "needs_review" and len(calls) == 1
    assert not search(client, h, "transcript").json()["results"]
    v = job["document_version_id"]
    translation = f"/api/document-versions/{v}/translation"
    old = client.get(translation + "-estimate").json()
    res = client.post("/api/vision-jobs/" + job["id"] + "/review", headers=h, json=dict(confirmed=True))
    assert res.json()["status"] == "completed"
    hit = search(client, h, "transcript").json()["results"][0]
    assert hit["spans"][0]["precision"] == "page" and hit["spans"][0]["source_sentence_id"] is None
    assert (
        client.post(
            translation,
            headers={**h, "Idempotency-Key": "translation"},
            json=dict(confirmed=True, estimate_id=old["estimate_id"]),
        ).status_code
        == 409
    )
    new = client.get(translation + "-estimate").json()
    assert new["estimated_tokens"] > old["estimated_tokens"] == 0
    assert (
        client.post(
            translation,
            headers={**h, "Idempotency-Key": "translation"},
            json=dict(confirmed=True, estimate_id=new["estimate_id"]),
        ).status_code
        == 202
    )
    assert fixtures.worker(client.app).process_one_job()["status"] == "completed"
    assert len(calls) == 1
    login(client, "usr_an_admin")
    assert client.get("/api/admin/finops").json()["pricing"]["estimated_cost"] is None
    with s.db.connect() as c:
        c.execute(
            "insert into provider_rate_cards values('openai','gpt-6-luna',1,9999999999,'USD',2,1,4,true,true)"
        )
    row = client.get("/api/admin/finops?provider=luna").json()["service_breakdown"][0]
    assert Decimal(row["estimated_cost"]) == Decimal("0.0021") and row["provider_tokens"] == 900
    assert row["image_tokens"] == 400 and row["cached_input_tokens"] == 100
    assert (
        parse(
            dict(region_id="x", purpose="vision_ocr"),
            json.dumps(dict(region_id="other", text="999", description="", uncertain=False)),
        )
        is None
    )


@pytest.mark.parametrize("stage", ["held", "dispatched", "cancel"])
def test_recover_stale_without_repeating(client, monkeypatch, stage):
    service = configure(client)
    url, h, body, _ = prepare(client)
    monkeypatch.setattr(service, "finish" if stage == "dispatched" else "dispatch", lambda *_: None)
    job = client.post(url + "-jobs", headers=h, json=body).json()
    assert job["held_tokens"] > 0
    path = "/api/vision-jobs/" + job["id"]
    if stage == "cancel":
        assert client.post(path + "/cancel", headers=h).json()["status"] == "cancelled"
    with service.db.connect() as c:
        c.execute("UPDATE vision_jobs SET lease_until=0")
    fresh = Vision(service.gateway, service.storage)
    assert fresh.recover() == int(stage != "cancel")
    assert fresh.recover() == 0
    state = client.get(path).json()
    assert state["status"] == ("unknown" if stage == "dispatched" else "cancelled")
    assert state["held_tokens"] == (job["held_tokens"] if stage == "dispatched" else 0)
    assert client.post(url + "-jobs", headers=h, json=body).json()["id"] == job["id"]
    with service.db.connect() as c:
        assert c.execute("select count(*) from ai_attempts").fetchone()[0] == int(stage == "dispatched")


def test_expired_quote_owner_and_version_isolation(client, monkeypatch):
    s = configure(client)
    url, h, body, q = prepare(client)
    with monkeypatch.context() as patch:
        patch.setattr(s, "now", lambda: q["expires_at"] + 1)
        assert client.post(url + "-jobs", headers=h, json=body).status_code == 409
    job = client.post(url + "-jobs", headers=h, json=body).json()
    assert job["status"] == "needs_review"
    data = scan(True)
    for owner in ("usr_minh", "usr_lan"):
        headers = login(client, owner)
        from test_day04_ingestion_backend import upload
        notebook = "nb_lan_econ" if owner == "usr_lan" else "nb_minh_notes"
        response = upload(client, data, key="separate", headers=headers, notebook=notebook)
        assert response.status_code == 202
        fixtures.ingest(client.app)
        vid = response.json()["version_id"]
        assert vid != job["document_version_id"]
        endpoint = f"/api/document-versions/{vid}/vision"
        assert not client.get(endpoint).json()["regions"][0]["cached"]
        assert (
            client.post(
                endpoint + "-jobs", headers={**headers, "Idempotency-Key": "different"}, json=body
            ).status_code
            == 409
        )
    with s.db.connect() as c:
        assert c.execute("select count(*) from ai_attempts").fetchone()[0] == 1
