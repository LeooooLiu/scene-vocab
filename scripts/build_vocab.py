#!/usr/bin/env python3
"""Validate and compile data/packs/*.json into data/vocab.json."""
import glob
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PACKS_DIR = os.path.join(ROOT, "data", "packs")
OUT_PATH = os.path.join(ROOT, "data", "vocab.json")

REQUIRED_WORD_FIELDS = [
    "id",
    "word",
    "phonetic",
    "pos",
    "level",
    "shortMeaning",
    "coreImage",
    "chunk",
    "cloze",
    "scenes",
    "cet6Tip",
]


def main() -> int:
    pack_files = sorted(glob.glob(os.path.join(PACKS_DIR, "*.json")))
    if not pack_files:
        print("ERROR: No pack files found.", file=sys.stderr)
        return 1

    themes = []
    all_words = []
    seen_ids = set()
    seen_words = set()
    errors = []

    for pf in pack_files:
        with open(pf, "r", encoding="utf-8") as f:
            pack = json.load(f)
        theme = pack["theme"]
        themes.append(theme)
        theme_id = theme["id"]

        for idx, item in enumerate(pack["words"]):
            loc = f"{os.path.basename(pf)}[{idx}] ({item.get('id', '?')})"
            for field in REQUIRED_WORD_FIELDS:
                if field not in item or not item[field]:
                    errors.append(f"{loc}: missing field '{field}'")

            wid = item["id"]
            wlow = item["word"].strip().lower()
            if wid in seen_ids:
                errors.append(f"{loc}: duplicate id '{wid}'")
            if wlow in seen_words:
                errors.append(f"{loc}: duplicate word '{wlow}'")
            seen_ids.add(wid)
            seen_words.add(wlow)

            if item["level"] not in ("L1", "L2"):
                errors.append(f"{loc}: invalid level '{item['level']}'")

            cloze = item["cloze"]
            if cloze.get("scene") not in ("daily", "work", "cet6"):
                errors.append(f"{loc}: invalid cloze.scene '{cloze.get('scene')}'")
            if "___" not in cloze.get("sentence", ""):
                errors.append(f"{loc}: cloze.sentence missing '___'")
            if not cloze.get("promptZh") or not cloze.get("answer"):
                errors.append(f"{loc}: cloze missing promptZh or answer")

            scenes = item["scenes"]
            for sk in ("daily", "work", "cet6"):
                sc = scenes.get(sk)
                if not sc or not sc.get("en") or not sc.get("zh") or not sc.get("highlight"):
                    errors.append(f"{loc}: incomplete scene '{sk}'")
                    continue
                hl = sc["highlight"]
                en = sc["en"]
                if "..." in hl:
                    parts = [p.strip() for p in hl.split("...") if p.strip()]
                    for part in parts:
                        if part.lower() not in en.lower():
                            errors.append(f"{loc}: scene '{sk}' highlight part '{part}' not found in en")
                else:
                    if hl.lower() not in en.lower():
                        errors.append(f"{loc}: scene '{sk}' highlight '{hl}' not found in en: {en}")

            compiled = dict(item)
            compiled["theme"] = theme_id
            compiled["audio"] = {
                "word": f"audio/{wid}__word.mp3",
                "daily": f"audio/{wid}__daily.mp3",
                "work": f"audio/{wid}__work.mp3",
                "cet6": f"audio/{wid}__cet6.mp3",
            }
            img_rel = f"images/{wid}.webp"
            if os.path.exists(os.path.join(ROOT, img_rel)):
                compiled["image"] = img_rel
            all_words.append(compiled)

    themes.sort(key=lambda t: t["order"])
    l1_count = sum(1 for w in all_words if w["level"] == "L1")
    l2_count = sum(1 for w in all_words if w["level"] == "L2")

    if errors:
        print(f"VALIDATION FAILED ({len(errors)} errors):", file=sys.stderr)
        for e in errors[:40]:
            print("  -", e, file=sys.stderr)
        return 1

    out = {
        "version": "1.1.0",
        "meta": {
            "total": len(all_words),
            "l1Count": l1_count,
            "l2Count": l2_count,
            "themeCount": len(themes),
            "imageCount": sum(1 for w in all_words if w.get("image")),
        },
        "themes": themes,
        "words": all_words,
    }
    with open(OUT_PATH, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)

    print(f"OK: Compiled {len(all_words)} words (L1={l1_count}, L2={l2_count}) across {len(themes)} themes -> {OUT_PATH}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
