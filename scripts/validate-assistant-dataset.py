#!/usr/bin/env python3
"""Validate versioned assistant JSONL without printing user utterances."""
import argparse, json, re, sys, unicodedata
from datetime import date
from pathlib import Path

INTENTS = {"find_screening", "recommend_movie", "find_seats", "unknown"}
SPLITS = {"train", "validation", "test"}
ZONES = {"front", "middle", "back", "any"}
WINDOWS = {"morning", "afternoon", "evening", "late", None}
DAYS = {"today", "tomorrow", "weekend", None}
FIELDS = {"schemaVersion", "utteranceId", "groupId", "source", "split", "text", "intent", "movieTitle", "genres", "excludedGenres", "seatZone", "timeWindow", "day", "specificDate", "hourFrom", "partySize", "budget", "annotationNote"}
REQUIRED = {"schemaVersion", "utteranceId", "groupId", "source", "split", "text", "intent", "movieTitle", "genres", "excludedGenres", "seatZone", "timeWindow", "day", "specificDate", "hourFrom", "partySize", "budget"}

def norm(text):
    text = unicodedata.normalize("NFD", text.casefold()).replace("đ", "d")
    return "".join(ch for ch in text if unicodedata.category(ch) != "Mn")

def validate(paths):
    errors, rows = [], []
    for path in paths:
        for line_no, raw in enumerate(path.read_text(encoding="utf-8-sig").splitlines(), 1):
            if not raw.strip(): continue
            prefix = f"{path}:{line_no}"
            try: row = json.loads(raw)
            except json.JSONDecodeError as exc:
                errors.append(f"{prefix}: invalid JSON ({exc.msg})"); continue
            if not isinstance(row, dict): errors.append(f"{prefix}: expected object"); continue
            missing, extra = REQUIRED - row.keys(), row.keys() - FIELDS
            if missing: errors.append(f"{prefix}: missing {', '.join(sorted(missing))}")
            if extra: errors.append(f"{prefix}: unknown {', '.join(sorted(extra))}")
            if row.get("schemaVersion") != 1: errors.append(f"{prefix}: schemaVersion must be 1")
            if row.get("source") not in {"human", "synthetic"}: errors.append(f"{prefix}: invalid source")
            if row.get("split") not in SPLITS: errors.append(f"{prefix}: invalid split")
            if row.get("intent") not in INTENTS: errors.append(f"{prefix}: invalid intent")
            if row.get("seatZone") not in ZONES: errors.append(f"{prefix}: invalid seatZone")
            if row.get("timeWindow") not in WINDOWS: errors.append(f"{prefix}: invalid timeWindow")
            if row.get("day") not in DAYS: errors.append(f"{prefix}: invalid day")
            if not isinstance(row.get("text"), str) or len(row.get("text", "").strip()) < 2: errors.append(f"{prefix}: invalid text")
            for key in ("genres", "excludedGenres"):
                if not isinstance(row.get(key), list) or not all(isinstance(value, str) for value in row.get(key, [])): errors.append(f"{prefix}: {key} must contain strings")
            if row.get("movieTitle") is not None and not isinstance(row.get("movieTitle"), str): errors.append(f"{prefix}: movieTitle must be a string or null")
            if row.get("budget") is not None and (isinstance(row.get("budget"), bool) or not isinstance(row.get("budget"), (int, float)) or row["budget"] < 0): errors.append(f"{prefix}: budget must be a nonnegative number or null")
            if row.get("hourFrom") is not None and (type(row["hourFrom"]) is not int or not 0 <= row["hourFrom"] <= 23): errors.append(f"{prefix}: invalid hourFrom")
            if row.get("partySize") is not None and (type(row["partySize"]) is not int or not 1 <= row["partySize"] <= 5): errors.append(f"{prefix}: invalid partySize")
            if row.get("specificDate") is not None:
                try:
                    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", row["specificDate"]): raise ValueError()
                    date.fromisoformat(row["specificDate"])
                except (ValueError, TypeError): errors.append(f"{prefix}: specificDate must be a real YYYY-MM-DD date")
            rows.append((prefix, row))
    ids, texts, groups, sources = set(), {}, {}, {}
    for prefix, row in rows:
        if row.get("utteranceId") in ids: errors.append(f"{prefix}: duplicate utteranceId")
        ids.add(row.get("utteranceId"))
        text = norm(row.get("text", ""))
        if text in texts: errors.append(f"{prefix}: normalized text duplicates {texts[text]}")
        texts[text] = prefix
        group = row.get("groupId")
        if group in groups and groups[group] != row.get("split"): errors.append(f"{prefix}: groupId crosses splits")
        if group in sources and sources[group] != row.get("source"): errors.append(f"{prefix}: groupId mixes data sources")
        groups[group], sources[group] = row.get("split"), row.get("source")
    return errors, rows

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("paths", nargs="+", type=Path, help="JSONL files covering one or more splits")
    args = parser.parse_args()
    errors, rows = validate(args.paths)
    if errors:
        print("Dataset validation failed:\n- " + "\n- ".join(errors)); return 1
    counts = {}
    for _, row in rows:
        key = f"{row['source']}/{row['split']}"; counts[key] = counts.get(key, 0) + 1
    print(json.dumps({"schemaVersion": 1, "utteranceCount": len(rows), "counts": counts, "uniqueTexts": True, "groupSplitLeakage": False}, indent=2))
    return 0

if __name__ == "__main__": sys.exit(main())
