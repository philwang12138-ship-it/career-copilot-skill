#!/usr/bin/env python3
"""Check local JD archive links, stable identifiers and category counts.

Run from any directory: python scripts/validate_jd_library.py
Only reads local Skill files; does not log into recruiting platforms.
"""
from __future__ import annotations

import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LIBRARY = ROOT / "references" / "jd-library"
ROOT_TABLE = re.compile(r"^\| \[JD-(\d{3,})\]\(([^)]+\.md)\) \|", re.MULTILINE)
CATEGORY_TABLE = re.compile(r"^\| \[JD-(\d{3,})\]\((materials/JD-\d+\.md)\) \|", re.MULTILINE)


def main() -> int:
    errors = []
    index_path = LIBRARY / "README.md"
    if not index_path.is_file():
        print("ERROR: main JD index does not exist", file=sys.stderr)
        return 1
    rows = ROOT_TABLE.findall(index_path.read_text(encoding="utf-8"))
    indexed = {}
    for number, link in rows:
        jid = f"JD-{number}"
        path = (LIBRARY / link).resolve()
        if jid in indexed:
            errors.append(f"Duplicate main index id {jid}")
        indexed[jid] = path
        if not path.is_relative_to(LIBRARY.resolve()):
            errors.append(f"Index path escapes library: {link}")
        elif not path.is_file():
            errors.append(f"Index path missing: {link}")
        elif path.name != jid + ".md":
            errors.append(f"Index id/path conflict: {jid} vs {link}")

    found = {}
    for path in LIBRARY.glob("*/materials/JD-*.md"):
        jid = path.stem
        if jid in found:
            errors.append(f"Duplicate underlying file ID: {jid}")
        found[jid] = path.resolve()
        data = path.read_text(encoding="utf-8")
        if not data.lstrip().startswith("# " + jid):
            errors.append(f"First heading does not match {jid}: {path}")
        if "收集日期" not in data:
            errors.append(f"Collection date absent: {path}")
        if "原文" not in data:
            errors.append(f"JD source text not labeled: {path}")

    if set(found) != set(indexed):
        errors.append("IDs in main index and file tree differ: " + str(sorted(set(found) ^ set(indexed))))
    for jid, path in found.items():
        if indexed.get(jid) != path:
            errors.append(f"Path mismatch for {jid}")

    counts = Counter()
    for category in (p for p in LIBRARY.iterdir() if p.is_dir()):
        cat_index = category / "README.md"
        if not cat_index.is_file():
            errors.append(f"Category index missing: {category.name}")
            continue
        cat_rows = CATEGORY_TABLE.findall(cat_index.read_text(encoding="utf-8"))
        cat_ids = {f"JD-{number}" for number, _ in cat_rows}
        if len(cat_ids) != len(cat_rows):
            errors.append(f"Duplicate index item in {category.name}")
        file_ids = {p.stem for p in category.glob("materials/JD-*.md")}
        if cat_ids != file_ids:
            errors.append(f"Category {category.name}: index and file ids disagree")
        for number, link in cat_rows:
            jid = f"JD-{number}"
            if (category / link).resolve() != found.get(jid):
                errors.append(f"Wrong relative category link: {category.name}/{link}")
        counts[category.name] = len(file_ids)

    for p in ROOT.rglob("*.md"):
        data = p.read_text(encoding="utf-8")
        if "/Users/mac/" in data:
            errors.append(f"Hard-coded local machine path in {p.relative_to(ROOT)}")
        for link in re.findall(r"\]\(([^)]+)\)", data):
            if link.startswith(("http://", "https://", "mailto:", "#")):
                continue
            dest = (p.parent / link.split("#", 1)[0]).resolve()
            if not dest.exists():
                errors.append(f"Broken relative markdown link in {p.relative_to(ROOT)}: {link}")

    if errors:
        print("JD library validation FAILED:", file=sys.stderr)
        for error in errors:
            print("- " + error, file=sys.stderr)
        return 1
    print(f"JD library validated: {len(found)} unique JDs; categories: " + ", ".join(f"{name}={cnt}" for name, cnt in sorted(counts.items())))
    return 0


if __name__ == "__main__":
    sys.exit(main())
