"""Prospective DEV instrumentation only. Never retrofit missing links in older observations."""

from copy import deepcopy
from typing import Any

Row = dict[str, Any]


def capture(client: Any, message: Row, versions: list[str]) -> Row:
    """Call for every synthetic turn, including corrections. Keep block to source links local."""
    if message["role"] != "assistant" or len(versions) != len(set(versions)):
        raise ValueError("Expected an assistant turn and an unambiguous document order")
    refs: list[Row] = []
    aliases: dict[str, str] = {}
    for ref in message["citations"]:
        key = ref["id"]
        if key in aliases:
            raise ValueError("Duplicate citation")
        response = client.get(f"/api/chat/messages/{message['id']}/citations/{key}")
        response.raise_for_status()
        hit = response.json()
        if any(hit[k] != ref[k] for k in ("id", "document_version_id", "page_number")):
            raise ValueError("Source location mismatch")
        aliases[key] = f"ref{len(refs) + 1}"
        refs.append(
            dict(
                id=aliases[key],
                document=versions.index(hit["document_version_id"]),
                page=hit["page_number"],
                excerpt=hit["excerpt"],
            )
        )
    linked: set[str] = set()
    blocks = deepcopy(message["blocks"])
    for block in blocks:
        keys = block["citation_ids"]
        if len(keys) != len(set(keys)) or not set(keys) <= aliases.keys():
            raise ValueError("Ambiguous or missing block source")
        linked.update(keys)
        block["citation_ids"] = [aliases[k] for k in keys]
    if linked != aliases.keys():
        raise ValueError("Unattached citation")
    return dict(reply=message["text"], render_blocks=blocks, refs=refs)


def confirmation(history: Row, expected_kind: str) -> tuple[str, Row]:
    """Construct a simulated click on the latest server offer. Never execute or approve here."""
    last = history["items"][-1]
    chat = history["conversation"]
    offer = last.get("proposal") or {}
    if (
        last["role"] != "assistant"
        or chat["last_message_id"] != last["id"]
        or offer.get("kind") != expected_kind
    ):
        raise ValueError("Missing or stale proposal")
    data: Row = dict(
        text="Synthetic user confirmation", parent_message_id=last["id"], proposal_revision=last["revision"]
    )
    if expected_kind == "calculate":
        data.update(mode="analysis", analysis=deepcopy(offer["analysis"]))
    elif expected_kind == "search_consent":
        data.update(external_search=True, research_query=offer["research_query"])
    elif expected_kind == "draft_feedback":
        data.update(feedback=deepcopy(offer["feedback"]))
    else:
        raise ValueError("Unsupported proposal")
    return f"chat/conversations/{chat['id']}/turns", data
