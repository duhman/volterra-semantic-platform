#!/usr/bin/env python3
"""
Ingest Slack threads from exported JSON files into pgvector.

Usage: python3 scripts/ingest-slack.py [--hours N] [--all]

Options:
  --hours N   Only ingest threads with activity in the last N hours (default: all)
  --all       Process all available data (default)
"""

import os
import json
import hashlib
import subprocess
import argparse
from pathlib import Path
from datetime import datetime, timezone
from collections import defaultdict
from dotenv import load_dotenv

load_dotenv(override=True)

# Configuration
DATA_DIR = Path("./data/slack-exports/help-me-platform")
CHANNEL_ID = os.getenv("HELP_ME_PLATFORM_CHANNEL_ID", "YOUR_SLACK_CHANNEL_ID")
CHANNEL_NAME = "#help-me-platform"
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

# Message subtypes to skip
SKIP_SUBTYPES = {
    "channel_join", "channel_leave", "channel_topic", "channel_purpose",
    "channel_name", "channel_archive", "channel_unarchive", "pinned_item",
    "unpinned_item", "file_comment", "thread_broadcast"
}

# Ops Corner threads to skip
OPS_CORNER_PREFIX = "Ops Corner Today"


def ts_to_datetime(ts: str) -> datetime:
    """Convert Slack timestamp to datetime."""
    try:
        seconds = float(ts.split(".")[0])
        return datetime.fromtimestamp(seconds, tz=timezone.utc)
    except (ValueError, IndexError):
        return datetime.now(timezone.utc)


def extract_text(message: dict) -> str:
    """Extract text from message, including blocks."""
    parts = []

    # Basic text
    if message.get("text"):
        parts.append(message["text"].strip())

    # Rich text blocks
    blocks = message.get("blocks", [])
    for block in blocks:
        if block.get("type") != "rich_text":
            continue
        for el in block.get("elements", []):
            if el.get("type") == "rich_text_section":
                section_text = "".join(
                    child.get("text", "") for child in el.get("elements", [])
                )
                if section_text.strip():
                    parts.append(section_text.strip())
            elif el.get("type") == "rich_text_list":
                for item in el.get("elements", []):
                    item_text = "".join(
                        child.get("text", "") for child in item.get("elements", [])
                    )
                    if item_text.strip():
                        parts.append(f"- {item_text.strip()}")

    # File attachments
    for file in message.get("files", []):
        name = file.get("name", "file")
        url = file.get("permalink") or file.get("url_private", "")
        parts.append(f"[Attachment: {name}] {url}")

    return "\n".join(parts)


def normalize_message(message: dict) -> dict | None:
    """Normalize a message for processing."""
    if message.get("subtype") in SKIP_SUBTYPES:
        return None
    if message.get("type") != "message":
        return None
    if not message.get("ts"):
        return None

    text = extract_text(message)
    user = message.get("user", "")
    username = (
        message.get("username") or
        message.get("user_profile", {}).get("real_name") or
        message.get("user_profile", {}).get("display_name") or
        user
    )

    return {
        "ts": message["ts"],
        "text": text,
        "user": user,
        "username": username
    }


def render_thread(thread_ts: str, messages: list[dict]) -> str:
    """Render a thread as a text document."""
    if not messages:
        return ""

    # Sort by timestamp
    messages = sorted(messages, key=lambda m: float(m["ts"].split(".")[0]))

    # Calculate metadata
    start_dt = ts_to_datetime(messages[0]["ts"])
    end_dt = ts_to_datetime(messages[-1]["ts"])
    participants = list(set(m.get("user") or m.get("username", "") for m in messages))
    root_author = messages[0].get("username") or messages[0].get("user", "unknown")
    permalink = f"https://your-workspace.slack.com/archives/{CHANNEL_ID}/p{thread_ts.replace('.', '')}"

    # Build header
    header = [
        f"Channel: {CHANNEL_NAME} ({CHANNEL_ID})",
        f"Thread TS: {thread_ts}",
        f"Messages: {len(messages)}",
        f"Participants: {len(participants)}",
        f"Root author: {root_author}",
        f"Date range: {start_dt.isoformat()} -> {end_dt.isoformat()}",
        f"Permalink: {permalink}"
    ]

    # Build body
    body_lines = []
    for msg in messages:
        when = ts_to_datetime(msg["ts"]).isoformat()
        author = msg.get("username") or msg.get("user", "unknown")
        text = msg.get("text", "(no text)")
        body_lines.append(f"[{when}] {author}: {text}")

    return "\n".join(header) + "\n\n----\n" + "\n\n".join(body_lines)


def generate_embedding(text: str) -> list[float]:
    """Generate embedding using Edge Function via curl."""
    url = f"{SUPABASE_URL}/functions/v1/generate-embedding"

    payload = json.dumps({"text": text, "model": "text-embedding-3-small"})

    result = subprocess.run(
        ["curl", "-s", url, "-H", "Content-Type: application/json", "-d", payload],
        capture_output=True,
        text=True,
        timeout=60
    )

    if result.returncode != 0:
        raise Exception(f"curl failed: {result.stderr}")

    data = json.loads(result.stdout)
    if "error" in data:
        raise Exception(f"Embedding API error: {data['error']}")
    if "embedding" not in data:
        raise Exception(f"Missing embedding in response: {result.stdout[:200]}")

    return data["embedding"]


def upsert_thread(
    thread_ts: str,
    content: str,
    embedding: list[float],
    participants: list[str],
    root_author: str,
    message_count: int,
    date_start: datetime,
    date_end: datetime,
    slack_link: str,
    checksum: str
) -> bool:
    """Upsert thread via RPC function."""
    url = f"{SUPABASE_URL}/rest/v1/rpc/upsert_slack_thread"

    body = {
        "p_thread_ts": thread_ts,
        "p_channel_id": CHANNEL_ID,
        "p_channel_name": CHANNEL_NAME,
        "p_content": content,
        "p_embedding": f"[{','.join(str(x) for x in embedding)}]",
        "p_participants": participants,
        "p_root_author": root_author,
        "p_message_count": message_count,
        "p_date_start": date_start.isoformat(),
        "p_date_end": date_end.isoformat(),
        "p_slack_link": slack_link,
        "p_checksum": checksum
    }

    result = subprocess.run(
        [
            "curl", "-s", "-X", "POST", url,
            "-H", f"apikey: {SUPABASE_SERVICE_ROLE_KEY}",
            "-H", f"Authorization: Bearer {SUPABASE_SERVICE_ROLE_KEY}",
            "-H", "Content-Type: application/json",
            "-d", json.dumps(body)
        ],
        capture_output=True,
        text=True,
        timeout=30
    )

    if result.returncode != 0:
        print(f"  Upsert failed: {result.stderr}")
        return False

    if result.stdout and "error" in result.stdout.lower():
        print(f"  Upsert failed: {result.stdout}")
        return False

    return True


def load_threads_from_exports() -> dict[str, list[dict]]:
    """Load and group messages by thread from export files."""
    threads = defaultdict(list)

    json_files = sorted([f for f in DATA_DIR.glob("*.json") if f.stem.startswith("202")])
    print(f"Found {len(json_files)} export files")

    for file in json_files:
        try:
            with open(file) as f:
                messages = json.load(f)
        except Exception as e:
            print(f"  Error loading {file.name}: {e}")
            continue

        for msg in messages:
            normalized = normalize_message(msg)
            if not normalized:
                continue

            # Group by thread_ts (or use ts for root messages)
            thread_ts = msg.get("thread_ts") or msg["ts"]
            threads[thread_ts].append(normalized)

    print(f"Found {len(threads)} unique threads")
    return threads


def is_ops_corner(messages: list[dict]) -> bool:
    """Check if thread is an Ops Corner thread (should be skipped)."""
    if not messages:
        return False
    root_text = messages[0].get("text", "")
    return OPS_CORNER_PREFIX in root_text


def main():
    parser = argparse.ArgumentParser(description="Ingest Slack threads to pgvector")
    parser.add_argument("--hours", type=int, help="Only ingest threads from last N hours")
    parser.add_argument("--all", action="store_true", help="Process all threads")
    parser.add_argument("--dry-run", action="store_true", help="Preview without uploading")
    args = parser.parse_args()

    print("Slack Thread Ingestion")
    print("Using text-embedding-3-small (1536 dimensions)\n")

    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise Exception("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")

    # Load threads from exports
    all_threads = load_threads_from_exports()

    # Filter if needed
    cutoff = None
    if args.hours:
        cutoff = datetime.now(timezone.utc).timestamp() - (args.hours * 3600)
        print(f"Filtering to threads with activity in last {args.hours} hours")

    threads_to_process = []
    for thread_ts, messages in all_threads.items():
        if not messages:
            continue

        # Skip Ops Corner threads
        if is_ops_corner(messages):
            continue

        # Check recency if cutoff specified
        if cutoff:
            latest = max(float(m["ts"].split(".")[0]) for m in messages)
            if latest < cutoff:
                continue

        threads_to_process.append((thread_ts, messages))

    print(f"Threads to process: {len(threads_to_process)}\n")

    if args.dry_run:
        print("DRY RUN - no data will be uploaded")
        for thread_ts, messages in threads_to_process[:5]:
            root_author = messages[0].get("username", "unknown")
            print(f"  {thread_ts}: {len(messages)} messages, root: {root_author}")
        if len(threads_to_process) > 5:
            print(f"  ... and {len(threads_to_process) - 5} more")
        return

    success = 0
    failed = 0

    for i, (thread_ts, messages) in enumerate(threads_to_process):
        progress = f"[{i+1}/{len(threads_to_process)}]"

        # Sort messages and extract metadata
        messages = sorted(messages, key=lambda m: float(m["ts"].split(".")[0]))
        root_author = messages[0].get("username") or messages[0].get("user", "unknown")
        participants = list(set(m.get("user") or m.get("username", "") for m in messages if m.get("user") or m.get("username")))
        date_start = ts_to_datetime(messages[0]["ts"])
        date_end = ts_to_datetime(messages[-1]["ts"])
        slack_link = f"https://your-workspace.slack.com/archives/{CHANNEL_ID}/p{thread_ts.replace('.', '')}"

        # Render content
        content = render_thread(thread_ts, messages)
        checksum = hashlib.sha256(content.encode()).hexdigest()

        print(f"{progress} {thread_ts} ({len(messages)} msgs, {root_author})...")

        try:
            # Generate embedding
            embedding = generate_embedding(content)

            # Upsert to database
            if upsert_thread(
                thread_ts=thread_ts,
                content=content,
                embedding=embedding,
                participants=participants,
                root_author=root_author,
                message_count=len(messages),
                date_start=date_start,
                date_end=date_end,
                slack_link=slack_link,
                checksum=checksum
            ):
                success += 1
            else:
                failed += 1

            # Rate limit
            import time
            time.sleep(0.35)

        except Exception as e:
            print(f"  Error: {e}")
            failed += 1

    print("\n" + "=" * 50)
    print("Ingestion complete!")
    print(f"  Success: {success}")
    if failed > 0:
        print(f"  Failed: {failed}")


if __name__ == "__main__":
    main()
