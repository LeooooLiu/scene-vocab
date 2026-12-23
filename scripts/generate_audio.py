#!/usr/bin/env python3
"""Batch-generate natural US neural MP3 audio clips via edge-tts."""
import asyncio
import json
import os
import sys
import time
import edge_tts

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VOCAB_PATH = os.path.join(ROOT, "data", "vocab.json")
VOICE_WORD = "en-US-AndrewMultilingualNeural"
VOICE_SENTENCE = "en-US-AndrewMultilingualNeural"
CONCURRENCY = 8
MAX_RETRIES = 4


async def synth_one(sem: asyncio.Semaphore, text: str, voice: str, out_path: str) -> tuple[bool, str]:
    if os.path.exists(out_path) and os.path.getsize(out_path) > 1024:
        return True, "cached"

    async with sem:
        for attempt in range(1, MAX_RETRIES + 1):
            try:
                tmp_path = out_path + ".tmp"
                comm = edge_tts.Communicate(text=text, voice=voice)
                await comm.save(tmp_path)
                if os.path.exists(tmp_path) and os.path.getsize(tmp_path) > 512:
                    os.replace(tmp_path, out_path)
                    return True, "generated"
                raise RuntimeError("Empty audio output")
            except Exception as exc:
                if attempt == MAX_RETRIES:
                    return False, f"{os.path.basename(out_path)}: {exc}"
                await asyncio.sleep(0.8 * attempt)
    return False, out_path


async def main() -> int:
    with open(VOCAB_PATH, "r", encoding="utf-8") as f:
        vocab = json.load(f)

    os.makedirs(os.path.join(ROOT, "audio"), exist_ok=True)
    jobs = []
    for item in vocab["words"]:
        audio = item["audio"]
        jobs.append((item["word"], VOICE_WORD, os.path.join(ROOT, audio["word"])))
        for sk in ("daily", "work", "cet6"):
            jobs.append((item["scenes"][sk]["en"], VOICE_SENTENCE, os.path.join(ROOT, audio[sk])))

    total = len(jobs)
    t0 = time.time()
    sem = asyncio.Semaphore(CONCURRENCY)

    done = 0
    generated = 0
    cached = 0
    failures = []

    async def run_job(job):
        nonlocal done, generated, cached
        text, voice, path = job
        ok, status = await synth_one(sem, text, voice, path)
        done += 1
        if ok:
            if status == "generated":
                generated += 1
            else:
                cached += 1
        else:
            failures.append(status)
        if done % 100 == 0 or done == total:
            elapsed = time.time() - t0
            print(f"Progress: {done}/{total} (new={generated}, cached={cached}, fail={len(failures)}) [{elapsed:.1f}s]", flush=True)

    await asyncio.gather(*(run_job(j) for j in jobs))

    if failures:
        print(f"FAILED {len(failures)} clips:", file=sys.stderr)
        for msg in failures[:20]:
            print("  -", msg, file=sys.stderr)
        return 1

    total_bytes = sum(os.path.getsize(path) for _, _, path in jobs)
    print(f"DONE: {total} clips ready ({total_bytes / (1024 * 1024):.2f} MB) in {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
