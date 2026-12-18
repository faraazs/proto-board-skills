#!/usr/bin/env python3
"""Append decisions to a project's decision log, deterministically.

The log is a Markdown file with one table of rows like
    | D12 | **Title.** Text. | Q3 | 2026-11-18 |
followed by a "## Still open" section. This script adds rows right after the
last D-row (never leaving blank lines inside the table) and can drop or add
"Still open" bullets.

Usage:
  log_decision.py DOC --text "**Title.** What was decided." --settles Q12
  log_decision.py DOC --text "..." --settles new --id D40 --date 2026-11-18
  log_decision.py DOC --resolve "Q62" --open "**Q70:** ..."   (edit Still open only)
  log_decision.py DOC --batch rows.json   # [{"text":..., "settles":...}, ...]

Prints the ids it wrote, one per line. Exit code 1 on a malformed log.
"""
import argparse, datetime, json, re, sys

ROW = re.compile(r"^\| D(\d+) \|")


def load(path):
    with open(path, encoding="utf-8") as f:
        return f.read().split("\n")


def add_rows(lines, rows, date):
    idx = [i for i, l in enumerate(lines) if ROW.match(l)]
    if not idx:
        sys.exit("no '| D<n> |' rows found; add the table header and one row by hand first")
    last = idx[-1]
    nxt = max(int(ROW.match(lines[i]).group(1)) for i in idx) + 1
    out, ids = [], []
    for r in rows:
        did = r.get("id") or f"D{nxt}"
        nxt = max(nxt, int(did[1:]) + 1)
        text = r["text"].replace("|", "\\|").replace("\n", " ").strip()
        out.append(f"| {did} | {text} | {r.get('settles', 'new')} | {r.get('date') or date} |")
        ids.append(did)
    return lines[: last + 1] + out + lines[last + 1 :], ids


def edit_open(lines, resolve, add):
    try:
        h = next(i for i, l in enumerate(lines) if l.strip().lower() == "## still open")
    except StopIteration:
        lines += ["", "## Still open", ""]
        h = len(lines) - 2
    end = next((i for i in range(h + 1, len(lines)) if lines[i].startswith("## ")), len(lines))
    body = [l for l in lines[h + 1 : end] if l.strip()]
    for key in resolve:
        body = [l for l in body if key not in l]
    body += [f"- {a}" for a in add]
    if not body:
        body = ["Nothing open."]
    return lines[: h + 1] + [""] + body + [""] + lines[end:]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("doc")
    ap.add_argument("--text")
    ap.add_argument("--settles", default="new")
    ap.add_argument("--id")
    ap.add_argument("--date", default=datetime.date.today().isoformat())
    ap.add_argument("--batch", help="JSON file: list of {text, settles, id?, date?}")
    ap.add_argument("--resolve", action="append", default=[], help="drop Still-open bullets containing this text")
    ap.add_argument("--open", action="append", default=[], help="add a Still-open bullet")
    a = ap.parse_args()

    lines = load(a.doc)
    rows = []
    if a.batch:
        with open(a.batch, encoding="utf-8") as f:
            rows = json.load(f)
    elif a.text:
        rows = [{"text": a.text, "settles": a.settles, "id": a.id}]
    ids = []
    if rows:
        lines, ids = add_rows(lines, rows, a.date)
    if a.resolve or a.open:
        lines = edit_open(lines, a.resolve, a.open)
    while len(lines) > 1 and lines[-1] == "" and lines[-2] == "":
        lines.pop()
    with open(a.doc, "w", encoding="utf-8") as f:
        f.write("\n".join(lines))
    print("\n".join(ids))


if __name__ == "__main__":
    main()
