"""Validate chatbot/college_data.json before committing or deploying.

Usage:
    python scripts/validate_kb.py
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KB_PATH = ROOT / "chatbot" / "college_data.json"

ALLOWED_STATUSES = {"verified", "demo_placeholder", "unavailable", "system_feature"}
PLACEHOLDER_PATTERNS = (
    r"\bABC College\b",
    r"\bDr\. ABC\b",
    r"\+91-9876543210",
    r"info@abccollege\.edu",
    r"Main Campus, City, State",
)


def validate_kb(data: dict) -> tuple[list[str], list[str]]:
    """Return (errors, unverified_checklist_items)."""
    errors: list[str] = []
    unverified: list[str] = []

    if not isinstance(data, dict):
        return (["Knowledge base root must be a JSON object."], [])

    if data.get("schema_version") != 2:
        errors.append("schema_version must be 2.")

    for section in ("directory", "courses", "notices"):
        if not isinstance(data.get(section), list):
            errors.append(f"'{section}' must be a JSON array.")

    def check_item(section: str, item: dict, id_key: str) -> None:
        item_id = item.get(id_key, "<missing-id>")
        status = item.get("status")
        verified = item.get("verified")
        if status not in ALLOWED_STATUSES:
            errors.append(f"{section}.{item_id}: invalid status '{status}'.")
        if not isinstance(verified, bool):
            errors.append(f"{section}.{item_id}: 'verified' must be boolean.")

        text_blob = " ".join(str(item.get(k, "")) for k in ("value", "title", "body", "description"))
        if verified is True and status != "system_feature":
            src = item.get("source_url")
            updated = item.get("last_updated")
            if not src or not isinstance(src, str) or not src.startswith(("http://", "https://")):
                errors.append(f"{section}.{item_id}: verified=true requires a valid http(s) source_url.")
            if not updated or not isinstance(updated, str):
                errors.append(f"{section}.{item_id}: verified=true requires last_updated (e.g. '2026-12-26').")
            for pat in PLACEHOLDER_PATTERNS:
                if re.search(pat, text_blob, flags=re.IGNORECASE):
                    errors.append(f"{section}.{item_id}: marked verified=true but contains placeholder text matching /{pat}/.")
        elif verified is False:
            office = item.get("official_office") or "College Office"
            unverified.append(f"[{status}] {section}.{item_id} -> confirm with {office}")

    for entry in data.get("directory", []):
        if isinstance(entry, dict):
            check_item("directory", entry, "id")
    for course in data.get("courses", []):
        if isinstance(course, dict):
            check_item("courses", course, "code")
    for notice in data.get("notices", []):
        if isinstance(notice, dict):
            check_item("notices", notice, "id")

    return errors, unverified


def main() -> int:
    try:
        raw = json.loads(KB_PATH.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        print(f"ERROR: Could not read {KB_PATH}: {exc}")
        return 1

    errors, unverified = validate_kb(raw)
    if errors:
        print("VALIDATION FAILED:")
        for e in errors:
            print(f"  - {e}")
        return 1

    print(f"KB VALIDATION PASSED (schema v{raw.get('schema_version')}, data_status={raw.get('data_status')})")
    print(f"Records awaiting official verification ({len(unverified)}):")
    for item in unverified:
        print(f"  - {item}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
