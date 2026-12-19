"""Offline administration of the Lexora Web PostgreSQL database."""

from __future__ import annotations

import argparse
import json
import os
import sys
from pathlib import Path

from lexora_web.config import WebSettings
from lexora_web.database import LexoraDatabase
from lexora_web.migrations import migrate
from lexora_web.migrations.transfer import TransferError, transfer


def seed() -> None:
    from lexora_web.library.service import seed_dev_fixtures
    from lexora_web.library.storage import LocalPrivateStorage

    settings = WebSettings.from_env()
    if settings.env not in {"development", "test"} or settings.auth_mode != "dev_idp":
        raise TransferError("Seeding is only for development/test with dev_idp")
    db = LexoraDatabase(settings.database_url)
    try:
        db.seed_dev_fixtures(settings.oidc_issuer)
        seed_dev_fixtures(db, LocalPrivateStorage.from_settings(settings), settings)
    finally:
        db.close()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("migrate", help="Apply all schema revisions without seed data")
    commands.add_parser("seed", help="Explicit dev/test identities, releases and sample PDFs")
    for name, description in [
        ("dry-run", "Read SQLite via backup API and validate PDFs, keys and balances"),
        ("import", "Import into an empty migrated PostgreSQL schema, verify before commit"),
        ("verify", "Compare a committed import with the original snapshot and PDF store"),
    ]:
        command = commands.add_parser(name, help=description)
        command.add_argument("--source", required=True, type=Path, help="Day 06 Web SQLite file")
        command.add_argument("--storage", required=True, type=Path, help="Private storage root")
        if name == "dry-run":
            command.add_argument("--snapshot", type=Path, help="New protected file outside Git")
    args = parser.parse_args()
    url = os.environ.get("LEXORA_DATABASE_URL", "").strip()
    try:
        if args.command != "dry-run" and not url:
            raise TransferError("LEXORA_DATABASE_URL is required")
        if args.command == "migrate":
            migrate(url)
        elif args.command == "seed":
            seed()
        else:
            manifest = transfer(
                args.source,
                args.storage,
                "" if args.command == "dry-run" else url,
                apply=args.command == "import",
                output=getattr(args, "snapshot", None),
            )
            print(json.dumps(manifest, sort_keys=True))
    except TransferError as exc:
        print(str(exc), file=sys.stderr)
        return 1
    except Exception as exc:
        # Driver diagnostics may carry row data, SQL or secrets.
        print(
            f"{args.command} failed ({type(exc).__name__}). Check target, files and schema.", file=sys.stderr
        )
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
