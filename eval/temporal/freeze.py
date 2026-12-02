"""从已有采集库只读冻结公开业务记录；不导出设置、关注、核验候选或用户问答。"""
from __future__ import annotations

import argparse
import hashlib
import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def freeze(source: Path, output: Path) -> None:
    source = source.resolve(strict=True)
    if output.exists():
        raise ValueError("冻结输出已存在；请使用新路径，保留原试验版本")
    names = ("prices", "ranks", "events", "row_archive", "event_library", "event_revisions", "runs")
    run_fields = {"id", "source_id", "started_at", "status", "http_status", "bytes", "content_hash", "raw_path", "stored", "changed", "extracted", "cleaned", "rejected", "duration_ms", "failure_kind"}
    tables: dict[str, list[dict]] = {}
    with sqlite3.connect(source.as_uri() + "?mode=ro", uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        schema = db.execute("PRAGMA user_version").fetchone()[0]
        present = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for name in names:
            if name not in present:
                continue
            condition = " WHERE column_kind IN ('price','rank','event')" if name == "row_archive" else ""
            rows = [dict(r) for r in db.execute(f'SELECT * FROM "{name}"{condition} ORDER BY id')]
            if name == "runs":
                rows = [{k: v for k, v in r.items() if k in run_fields} for r in rows]
            tables[name] = rows
        db.rollback()

    raw = []
    for run in tables.get("runs", []):
        original = str(run.get("raw_path") or "")
        if not original:
            continue
        file = Path(original)
        if not file.is_absolute():
            file = source.parent / file
        file = file.resolve()
        try:
            relative = file.relative_to(source.parent)
        except ValueError:
            run["raw_path"] = ""
            raw.append({"runId": run["id"], "sourceId": run["source_id"], "available": False, "reason": "原文不在该采集目录内"})
            continue
        run["raw_path"] = relative.as_posix()
        actual = sha(file.read_bytes()) if file.is_file() else ""
        raw.append({"runId": run["id"], "sourceId": run["source_id"], "path": relative.as_posix(), "expectedSha256": run["content_hash"], "actualSha256": actual, "available": bool(actual), "matches": bool(actual) and actual == run["content_hash"]})
    if not any(r.get("matches") for r in raw):
        raise ValueError("没有可核对哈希的采集原文，不能标注为真实采集语料")
    document = {"formatVersion": 1, "provenance": "existing_real_collection", "sourceLabel": source.parent.name, "sourceSchema": schema, "frozenAt": datetime.now(timezone.utc).isoformat(), "tables": tables, "rawVerification": raw}
    output.parent.mkdir(parents=True, exist_ok=True)
    encoded = (json.dumps(document, ensure_ascii=False, indent=2) + "\n").encode("utf8")
    output.write_bytes(encoded)
    manifest = {"corpusFile": output.name, "sha256": sha(encoded), "sourceLabel": source.parent.name, "sourceSchema": schema, "rows": {k: len(v) for k, v in tables.items()}, "rawChecks": len(raw), "rawAvailable": sum(r["available"] for r in raw), "rawHashMatches": sum(bool(r.get("matches")) for r in raw)}
    output.with_suffix(".manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print(json.dumps(manifest, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("database", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    freeze(args.database, args.output)
