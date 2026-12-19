"""Immutable source offsets and identities, independent of the provider or job."""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Sequence
from typing import Any

SPLITTER_VERSION = "lexora-sentence-v1"

# Only adjacent punctuation or a quote may intervene before the word boundary.
# In particular, neither a decimal point nor a word broken across lines ends a sentence.
_END = re.compile(r"""(?<![.!?…])[.!?…]+["'”’»)\]}]*(?=\s|$)|[。！？]+[」』”’]*""")
_ABBREVIATION = re.compile(
    r"\b(?:(?:[A-Z]\.){2,}|[A-Z]\.|(?:Mr|Mrs|Ms|Dr|Prof|Gen|St|Fig|Figs|Eq|Sec|Vol|No|vs|et al)\.)$",
    re.IGNORECASE,
)


def split_sentences(text: str) -> list[tuple[int, int]]:
    """Half-open Python Unicode code-point offsets into canonical document_blocks.text."""
    spans = []
    start = len(text) - len(text.lstrip())
    for match in _END.finditer(text):
        end = match.end()
        if match[0] == "." and end < len(text) and _ABBREVIATION.search(text[max(start, end - 20) : end]):
            continue
        spans.append((start, end))
        start = end
        while start < len(text) and text[start].isspace():
            start += 1
    end = len(text.rstrip())
    if start < end:
        spans.append((start, end))
    return spans


def valid_rect(box: Sequence[float]) -> bool:
    """Chained comparisons reject infinities and NaN as well as degenerate boxes."""
    return len(box) == 4 and 0 <= box[0] < box[2] <= 1 and 0 <= box[1] < box[3] <= 1


def block_sentences(text: str, normalized_bbox: Sequence[float]) -> list[dict[str, Any]]:
    """Honest fallback when no reliable per-character alignment is available."""
    return [
        {
            "sentence_index": index,
            "start_offset": start,
            "end_offset": end,
            "source_text": text[start:end],
            "precision": "block",
            "rects": [list(normalized_bbox)] if valid_rect(normalized_bbox) else [],
        }
        for index, (start, end) in enumerate(split_sentences(text))
    ]


def source_sentences(
    owner_id: str,
    version_id: str,
    page_number: int,
    block_id: str,
    text: str,
    normalized_bbox: Sequence[float],
    sentences: Sequence[dict[str, Any]] | None = None,
) -> list[dict[str, Any]]:
    """Bind trusted extraction results to durable IDs once the block has been allocated."""
    # document_blocks.text stays authoritative even if old, partial or stale
    # extraction metadata survives. Reuse only matching geometry, never its text.
    result = block_sentences(text, normalized_bbox)
    if (
        sentences
        and len(sentences) == len(result)
        and all(
            cached.get(key) == sentence[key]
            for cached, sentence in zip(sentences, result, strict=True)
            for key in ("sentence_index", "start_offset", "end_offset", "source_text")
        )
    ):
        for cached, sentence in zip(sentences, result, strict=True):
            rects = cached.get("rects")
            if cached.get("precision") == "sentence" and rects and all(valid_rect(box) for box in rects):
                sentence.update(precision="sentence", rects=rects)
    for sentence in result:
        identity = [
            SPLITTER_VERSION,
            owner_id,
            version_id,
            page_number,
            block_id,
            sentence["start_offset"],
            sentence["end_offset"],
        ]
        digest = hashlib.sha256(json.dumps(identity, separators=(",", ":")).encode()).hexdigest()
        sentence.update(
            source_sentence_id="s_" + digest[:32],
            document_version_id=version_id,
            block_id=block_id,
            page_number=page_number,
        )
    return result
