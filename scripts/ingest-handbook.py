#!/usr/bin/env python3
"""
Ingest Employee Handbook into Leadership Coach database using Edge Function for embeddings.

Usage: python3 scripts/ingest-handbook.py
"""

import os
import hashlib
import json
import time
import re
import subprocess
from pathlib import Path
from dotenv import load_dotenv

load_dotenv(override=True)  # Override shell env vars with local .env

HANDBOOK_DIR = Path("./data/employee-handbook")
SUPABASE_URL = os.getenv("SUPABASE_URL")
SUPABASE_SERVICE_ROLE_KEY = os.getenv("SUPABASE_SERVICE_ROLE_KEY")

def generate_embedding(text: str) -> list[float]:
    """Generate embedding using Edge Function via curl (more reliable)."""
    url = f"{SUPABASE_URL}/functions/v1/generate-embedding"

    payload = json.dumps({"text": text, "model": "text-embedding-3-large"})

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


def parse_markdown(content: str, filename: str) -> list[dict]:
    """Parse markdown into chunks based on headings."""
    chunks = []
    lines = content.split("\n")

    # Create readable title from filename
    title = re.sub(r'([A-Z])', r' \1', filename.replace(".md", "")).strip()

    current_chunk = ""
    current_header = ""
    parent_header = ""
    level = 0

    for line in lines:
        # Check for heading
        heading_match = re.match(r'^(#{1,6})\s+(.+)', line)

        if heading_match:
            # Save previous chunk if substantial
            if len(current_chunk.strip()) > 50:
                chunks.append({
                    "source": "handbook",
                    "source_id": filename,
                    "title": title,
                    "chunk": current_chunk.strip(),
                    "metadata": {
                        "header": current_header,
                        "parentHeader": parent_header,
                        "level": level,
                        "fileType": "md"
                    },
                    "checksum": hashlib.sha256(current_chunk.strip().encode()).hexdigest()
                })

            # Update headers
            new_level = len(heading_match.group(1))
            new_header = heading_match.group(2).strip()

            if new_level <= 2:
                parent_header = ""
                title = new_header
            elif new_level > level:
                parent_header = current_header

            current_header = new_header
            level = new_level
            current_chunk = line + "\n"
        else:
            current_chunk += line + "\n"

    # Don't forget last chunk
    if len(current_chunk.strip()) > 50:
        chunks.append({
            "source": "handbook",
            "source_id": filename,
            "title": title,
            "chunk": current_chunk.strip(),
            "metadata": {
                "header": current_header,
                "parentHeader": parent_header,
                "level": level,
                "fileType": "md"
            },
            "checksum": hashlib.sha256(current_chunk.strip().encode()).hexdigest()
        })

    return chunks


def insert_document(chunk: dict, embedding: list[float]) -> bool:
    """Insert document via RPC function using curl."""
    url = f"{SUPABASE_URL}/rest/v1/rpc/insert_leadership_coach_document"

    body = {
        "p_source": chunk["source"],
        "p_source_id": chunk["source_id"],
        "p_title": chunk["title"],
        "p_chunk": chunk["chunk"],
        "p_embedding": f"[{','.join(str(x) for x in embedding)}]",
        "p_metadata": chunk["metadata"],
        "p_checksum": chunk["checksum"]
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
        print(f"  Insert failed: {result.stderr}")
        return False

    # Check for error in response
    if result.stdout and "error" in result.stdout.lower():
        print(f"  Insert failed: {result.stdout}")
        return False

    return True


def main():
    print("Employee Handbook Ingestion (Python)")
    print("Using text-embedding-3-large (3072 dimensions)\n")

    if not SUPABASE_URL or not SUPABASE_SERVICE_ROLE_KEY:
        raise Exception("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY")

    # Get markdown files
    files = sorted([f for f in HANDBOOK_DIR.iterdir()
                   if f.suffix == ".md" and not f.name.startswith("GEMINI")])

    print(f"Found {len(files)} markdown files\n")

    # Parse all files
    all_chunks = []
    for file in files:
        content = file.read_text()
        chunks = parse_markdown(content, file.name)
        print(f"  {file.name}: {len(chunks)} chunks")
        all_chunks.extend(chunks)

    print(f"\nTotal chunks to process: {len(all_chunks)}\n")

    success = 0
    failed = 0

    for i, chunk in enumerate(all_chunks):
        progress = f"[{i+1}/{len(all_chunks)}]"
        title_preview = chunk["title"][:40]
        print(f"{progress} {title_preview}... ({len(chunk['chunk'])} chars)")

        try:
            # Generate embedding
            embedding = generate_embedding(chunk["chunk"])

            # Insert document
            if insert_document(chunk, embedding):
                success += 1
            else:
                failed += 1

            # Rate limit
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
