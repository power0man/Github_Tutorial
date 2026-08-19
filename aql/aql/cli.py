"""Command-line entry point: python -m aql <command> [--dry-run]."""

import argparse

from . import approval, pipeline
from .config import load_settings
from .db import Database

COMMANDS = ("generate", "bot", "publish", "analytics", "report")


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="aql",
        description="Aql — autonomous AI social media account manager",
    )
    parser.add_argument("command", choices=COMMANDS)
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="no external APIs: placeholder assets, simulated approval/publish",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="publish: ignore posting-time slots and publish now",
    )
    args = parser.parse_args()

    settings = load_settings(dry_run=args.dry_run)

    if args.command == "bot":
        approval.run_bot(settings)
        return

    db = Database(settings.db_file)
    try:
        if args.command == "generate":
            pipeline.generate_batch(settings, db)
        elif args.command == "publish":
            count = pipeline.publish_approved(settings, db, force=args.force)
            print(f"[aql] published {count} post(s)")
        elif args.command == "analytics":
            count = pipeline.collect_analytics(settings, db)
            print(f"[aql] collected analytics for {count} post(s)")
        elif args.command == "report":
            print(pipeline.weekly_report(settings, db))
    finally:
        db.close()


if __name__ == "__main__":
    main()
