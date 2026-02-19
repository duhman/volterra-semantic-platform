#!/usr/bin/env python3
"""
HubSpot Ticket Ingestion Script

Fetches tickets from HubSpot, extracts conversation content,
generates embeddings, and upserts to Supabase pgvector.

Usage:
    python scripts/ingest-hubspot.py --limit 100
    python scripts/ingest-hubspot.py --ticket-id 12345678
    python scripts/ingest-hubspot.py --since 2024-01-01

Environment:
    HUBSPOT_PRIVATE_APP_TOKEN - HubSpot private app token
    OPENAI_API_KEY - OpenAI API key for embeddings
    SUPABASE_URL - Supabase project URL
    SUPABASE_SERVICE_ROLE_KEY - Supabase service role key
"""

import argparse
import hashlib
import json
import os
import subprocess
import sys
import time
from datetime import datetime, timedelta
from typing import Optional

# Load environment from .env file (override existing to use local .env values)
from pathlib import Path
script_dir = Path(__file__).parent
env_file = script_dir.parent / '.env'
if env_file.exists():
    with open(env_file) as f:
        for line in f:
            if '=' in line and not line.startswith('#'):
                key, value = line.strip().split('=', 1)
                os.environ[key] = value  # Override to use .env values

HUBSPOT_TOKEN = os.environ.get('HUBSPOT_PRIVATE_APP_TOKEN')
OPENAI_API_KEY = os.environ.get('OPENAI_API_KEY')
SUPABASE_URL = os.environ.get('SUPABASE_URL')
SUPABASE_KEY = os.environ.get('SUPABASE_SERVICE_ROLE_KEY')

HUBSPOT_API_BASE = "https://api.hubapi.com"
HUBSPOT_PORTAL_ID = "YOUR_PORTAL_ID"

# Message types to skip (system messages, etc.)
SKIP_ENGAGEMENT_TYPES = {'PUBLISHING_TASK', 'MEETING', 'TASK'}


def hubspot_request(endpoint: str, method: str = 'GET', data: dict = None) -> dict:
    """Make request to HubSpot API using curl for reliability"""
    url = f"{HUBSPOT_API_BASE}{endpoint}"

    cmd = ['curl', '-s', '-X', method, url,
           '-H', f'Authorization: Bearer {HUBSPOT_TOKEN}',
           '-H', 'Content-Type: application/json']

    if data:
        cmd.extend(['-d', json.dumps(data)])

    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0:
        raise Exception(f"HubSpot API error: {result.stderr}")

    return json.loads(result.stdout)


def fetch_tickets(limit: int = 100, since: str = None) -> list:
    """Fetch recent tickets from HubSpot"""
    print(f"Fetching up to {limit} tickets...")

    filter_groups = []
    if since:
        since_ts = int(datetime.fromisoformat(since).timestamp() * 1000)
        filter_groups.append({
            "filters": [{
                "propertyName": "createdate",
                "operator": "GTE",
                "value": str(since_ts)
            }]
        })

    search_request = {
        "filterGroups": filter_groups,
        "sorts": [{"propertyName": "createdate", "direction": "DESCENDING"}],
        "properties": [
            "subject", "content", "createdate", "hs_lastmodifieddate",
            "hs_ticket_priority", "hs_pipeline_stage", "hs_ticket_category",
            "hubspot_owner_id", "source_type"
        ],
        "limit": min(limit, 100)
    }

    result = hubspot_request("/crm/v3/objects/tickets/search", "POST", search_request)
    tickets = result.get("results", [])

    # Paginate if needed
    while result.get("paging", {}).get("next") and len(tickets) < limit:
        after = result["paging"]["next"]["after"]
        search_request["after"] = after
        result = hubspot_request("/crm/v3/objects/tickets/search", "POST", search_request)
        tickets.extend(result.get("results", []))

    return tickets[:limit]


def fetch_ticket_engagements(ticket_id: str) -> list:
    """Fetch engagements (emails, notes, calls) associated with a ticket"""
    endpoint = f"/crm/v3/objects/tickets/{ticket_id}/associations/engagements"

    try:
        result = hubspot_request(endpoint)
        engagement_ids = [r["id"] for r in result.get("results", [])]
    except Exception as e:
        print(f"  Warning: Could not fetch associations for {ticket_id}: {e}")
        return []

    engagements = []
    for eng_id in engagement_ids[:50]:  # Limit to 50 engagements per ticket
        try:
            eng = hubspot_request(f"/engagements/v1/engagements/{eng_id}")
            if eng.get("engagement", {}).get("type") not in SKIP_ENGAGEMENT_TYPES:
                engagements.append(eng)
        except Exception:
            continue

    return engagements


def render_conversation(ticket: dict, engagements: list) -> str:
    """Render ticket and engagements as plain text for embedding"""
    props = ticket.get("properties", {})

    lines = [
        f"Ticket ID: {ticket['id']}",
        f"Subject: {props.get('subject', 'No subject')}",
        f"Priority: {props.get('hs_ticket_priority', 'unknown')}",
        f"Category: {props.get('hs_ticket_category', 'unknown')}",
        f"Created: {props.get('createdate', 'unknown')}",
        "",
        "--- Conversation ---",
        ""
    ]

    # Initial ticket content
    if props.get("content"):
        lines.append(f"[Initial Request]\n{props['content']}\n")

    # Sort engagements by timestamp
    sorted_engagements = sorted(
        engagements,
        key=lambda e: e.get("engagement", {}).get("timestamp", 0)
    )

    for eng in sorted_engagements:
        eng_type = eng.get("engagement", {}).get("type", "")
        timestamp = eng.get("engagement", {}).get("timestamp", 0)
        dt = datetime.fromtimestamp(timestamp / 1000).isoformat() if timestamp else "unknown"

        metadata = eng.get("metadata", {})

        if eng_type == "EMAIL":
            from_email = metadata.get("from", {}).get("email", "unknown")
            subject = metadata.get("subject", "")
            body = metadata.get("text") or metadata.get("body") or ""
            # Clean HTML if present
            if "<" in body:
                # Simple HTML stripping
                import re
                body = re.sub(r'<[^>]+>', '', body)
            lines.append(f"[{dt}] EMAIL from {from_email}")
            if subject:
                lines.append(f"Subject: {subject}")
            lines.append(body[:2000])  # Limit body length
            lines.append("")

        elif eng_type == "NOTE":
            body = metadata.get("body", "")
            if "<" in body:
                import re
                body = re.sub(r'<[^>]+>', '', body)
            lines.append(f"[{dt}] NOTE")
            lines.append(body[:1000])
            lines.append("")

        elif eng_type == "CALL":
            body = metadata.get("body", "")
            duration = metadata.get("durationMilliseconds", 0) // 1000
            lines.append(f"[{dt}] CALL ({duration}s)")
            if body:
                lines.append(body[:1000])
            lines.append("")

    return "\n".join(lines)


def generate_embedding(text: str) -> list:
    """Generate embedding using OpenAI API via curl"""
    cmd = [
        'curl', '-s', 'https://api.openai.com/v1/embeddings',
        '-H', f'Authorization: Bearer {OPENAI_API_KEY}',
        '-H', 'Content-Type: application/json',
        '-d', json.dumps({
            "input": text[:8000],  # Limit input length
            "model": "text-embedding-3-small"
        })
    ]

    result = subprocess.run(cmd, capture_output=True, text=True)
    data = json.loads(result.stdout)

    if "error" in data:
        raise Exception(f"OpenAI error: {data['error']['message']}")

    return data["data"][0]["embedding"]


def upsert_transcript(ticket: dict, content: str, embedding: list, message_count: int):
    """Upsert ticket transcript to Supabase via RPC"""
    props = ticket.get("properties", {})
    ticket_id = ticket["id"]

    # Generate checksum for change detection
    checksum = hashlib.sha256(content.encode()).hexdigest()

    # Build HubSpot link
    hubspot_link = f"https://app-eu1.hubspot.com/contacts/{HUBSPOT_PORTAL_ID}/record/0-5/{ticket_id}"

    # Parse create date
    create_date = None
    if props.get("createdate"):
        try:
            create_date = datetime.fromisoformat(props["createdate"].replace("Z", "+00:00")).isoformat()
        except:
            pass

    rpc_body = {
        "p_ticket_id": ticket_id,
        "p_subject": props.get("subject", "No subject"),
        "p_content": content,
        "p_embedding": f"[{','.join(map(str, embedding))}]",
        "p_category": props.get("hs_ticket_category"),
        "p_priority": props.get("hs_ticket_priority"),
        "p_message_count": message_count,
        "p_hubspot_link": hubspot_link,
        "p_create_date": create_date,
        "p_checksum": checksum
    }

    cmd = [
        'curl', '-s', '-X', 'POST',
        f'{SUPABASE_URL}/rest/v1/rpc/upsert_ticket_transcript',
        '-H', f'apikey: {SUPABASE_KEY}',
        '-H', f'Authorization: Bearer {SUPABASE_KEY}',
        '-H', 'Content-Type: application/json',
        '-d', json.dumps(rpc_body)
    ]

    result = subprocess.run(cmd, capture_output=True, text=True)

    if result.returncode != 0 or '"error"' in result.stdout.lower():
        raise Exception(f"Supabase error: {result.stdout}")

    return True


def main():
    parser = argparse.ArgumentParser(description='Ingest HubSpot tickets to pgvector')
    parser.add_argument('--limit', type=int, default=50, help='Maximum tickets to process')
    parser.add_argument('--ticket-id', type=str, help='Process specific ticket ID')
    parser.add_argument('--since', type=str, help='Process tickets since date (YYYY-MM-DD)')
    parser.add_argument('--dry-run', action='store_true', help='Fetch but do not save')
    args = parser.parse_args()

    # Validate environment
    missing = []
    if not HUBSPOT_TOKEN:
        missing.append('HUBSPOT_PRIVATE_APP_TOKEN')
    if not OPENAI_API_KEY:
        missing.append('OPENAI_API_KEY')
    if not SUPABASE_URL:
        missing.append('SUPABASE_URL')
    if not SUPABASE_KEY:
        missing.append('SUPABASE_SERVICE_ROLE_KEY')

    if missing:
        print(f"Missing environment variables: {', '.join(missing)}")
        sys.exit(1)

    print("=" * 50)
    print("HubSpot Ticket Ingestion")
    print("=" * 50)

    # Fetch tickets
    if args.ticket_id:
        # Fetch single ticket
        result = hubspot_request(f"/crm/v3/objects/tickets/{args.ticket_id}?properties=subject,content,createdate,hs_ticket_priority,hs_ticket_category")
        tickets = [result]
    else:
        tickets = fetch_tickets(limit=args.limit, since=args.since)

    print(f"Found {len(tickets)} tickets to process")

    success = 0
    failed = 0
    skipped = 0

    for i, ticket in enumerate(tickets):
        ticket_id = ticket["id"]
        subject = (ticket.get("properties", {}).get("subject") or "No subject")[:50]
        print(f"\n[{i+1}/{len(tickets)}] Ticket {ticket_id}: {subject}...")

        try:
            # Fetch engagements
            engagements = fetch_ticket_engagements(ticket_id)
            print(f"  Found {len(engagements)} engagements")

            if len(engagements) == 0:
                print("  Skipping: No engagements")
                skipped += 1
                continue

            # Render content
            content = render_conversation(ticket, engagements)
            message_count = len(engagements)

            if args.dry_run:
                print(f"  [DRY RUN] Would save {len(content)} chars, {message_count} messages")
                success += 1
                continue

            # Generate embedding
            print("  Generating embedding...")
            embedding = generate_embedding(content)

            # Upsert to database
            print("  Saving to database...")
            upsert_transcript(ticket, content, embedding, message_count)

            print(f"  Success!")
            success += 1

            # Rate limit
            time.sleep(0.35)

        except Exception as e:
            print(f"  Error: {e}")
            failed += 1

    print("\n" + "=" * 50)
    print(f"Complete: {success} success, {failed} failed, {skipped} skipped")
    print("=" * 50)


if __name__ == "__main__":
    main()
