"""Repair one previously extracted page, preserving every existing block and sentence ID."""

import argparse
import hashlib
import json
import uuid
from typing import Any

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.ingestion.extraction import ENGINE_VERSION, DesktopPdfExtractionAdapter
from lexora_web.library.storage import LocalPrivateStorage

PAGE = """SELECT v.owner_id,v.content_hash,v.storage_key,p.id,p.engine_version
FROM document_versions v JOIN document_pages p ON p.document_version_id=v.id
WHERE v.id=%s AND p.page_number=%s AND v.status='ready' AND p.extraction_status='extracted'"""


def repair(db: LexoraDatabase, storage: Any, version: str, number: int, apply: bool = False) -> int:
    with db.connect() as conn:
        page = conn.execute(PAGE, (version, number)).fetchone()
    if not page:
        raise ValueError("Expected a ready version and an extracted page")
    if page["engine_version"] == ENGINE_VERSION + "+cells1":
        return 0
    adapter = DesktopPdfExtractionAdapter()
    with adapter.prepare_workspace(storage, page["storage_key"], "cells") as root:
        with (root / "source.pdf").open("rb") as source:
            if hashlib.file_digest(source, "sha256").hexdigest() != page["content_hash"]:
                raise ValueError("Unexpected PDF hash")
        extracted = adapter.extract_page(root, number)
    cells = [b for b in extracted.blocks if b.block_type == "table_number"]
    if not cells:
        return 0
    with db.transaction() as conn:
        current = conn.execute(PAGE + " FOR UPDATE", (version, number)).fetchone()
        if not current or tuple(current) != tuple(page):
            raise ValueError("Page changed, restart verification")
        rows = conn.execute(
            """SELECT block_index,text,normalized_bbox_json,row_links FROM document_blocks
            WHERE page_id=%s AND document_version_id=%s ORDER BY block_index FOR UPDATE""",
            (page["id"], version),
        ).fetchall()
        if len(rows) + len(cells) != len(extracted.blocks):
            raise ValueError("Layout changed")
        for row, block in zip(rows, extracted.blocks[: len(rows)], strict=True):
            if (
                row["block_index"] != block.block_index
                or row["text"] != block.text
                or row["row_links"]
                or json.loads(row["normalized_bbox_json"]) != list(block.normalized_bbox)
            ):
                raise ValueError("Existing block changed")
        if not apply:
            return len(cells)
        for cell in cells:
            conn.execute(
                """INSERT INTO document_blocks(id,owner_id,page_id,document_version_id,page_number,
                block_index,text,bbox_json,normalized_bbox_json,block_type,font_size,sentences_json)
                VALUES(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (
                    "block_" + uuid.uuid4().hex,
                    page["owner_id"],
                    page["id"],
                    version,
                    number,
                    cell.block_index,
                    cell.text,
                    json.dumps(cell.bbox),
                    json.dumps(cell.normalized_bbox),
                    cell.block_type,
                    cell.font_size,
                    json.dumps(cell.sentences),
                ),
            )
        for block in extracted.blocks:
            if block.row_links:
                conn.execute(
                    "UPDATE document_blocks SET row_links=%s WHERE page_id=%s AND block_index=%s",
                    (list(block.row_links), page["id"], block.block_index),
                )
        conn.execute(
            "UPDATE document_pages SET engine_version=%s,block_count=%s WHERE id=%s",
            (extracted.engine_version, len(extracted.blocks), page["id"]),
        )
    return len(cells)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version")
    parser.add_argument("page", type=int)
    parser.add_argument(
        "--apply", action="store_true", help="Append verified numeric cells (default dry run)"
    )
    args = parser.parse_args()
    settings = WebSettings.from_env()
    db = LexoraDatabase(settings.database_url)
    try:
        print(
            "Added" if args.apply else "Proposed",
            repair(db, LocalPrivateStorage.from_settings(settings), args.version, args.page, args.apply),
        )
    finally:
        db.close()


if __name__ == "__main__":
    main()
