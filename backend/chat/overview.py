"""Bounded document coverage and verification for Reader overviews."""

from bisect import bisect_right
from collections import Counter
from math import ceil

from backend.retrieval.keywords import fold
from backend.translation.sentences import split_sentences

from .store import Row

MAX_SOURCES = 20
MAX_SECTIONS = 8


def section_starts(page_count: int, headings: list[tuple[int, str]]) -> list[int]:
    """Use distinct extracted headings, with positional bands for unstructured PDFs."""
    labels = [(page, " ".join(fold(title).split())) for page, title in headings]
    frequency = Counter(title for _, title in labels)
    starts = sorted(
        {1}
        | {
            page
            for page, title in labels
            if 1 < page <= page_count
            and len(title) >= 4
            and frequency[title] == 1
            and title not in {"contents", "table of contents", "muc luc", "references", "tai lieu tham khao"}
        }
    )
    count = min(MAX_SECTIONS, len(starts))
    if count > 1:
        return [starts[i * len(starts) // count] for i in range(count)]
    count = min(5, ceil(page_count / 4))
    return [1 + i * page_count // count for i in range(count)]


def sections(hits: dict[str, Row], boundaries: dict[str, list[int]]) -> list[list[str]]:
    """Map exactly the sources in the provider input into document and section order."""
    grouped: dict[tuple[str, int], list[str]] = {}
    for key, hit in hits.items():
        version = hit["document_version_id"]
        part = bisect_right(boundaries.get(version, []), hit["page_number"])
        grouped.setdefault((version, part), []).append(key)
    document_order = {version: index for index, version in enumerate(boundaries)}
    ordered = sorted(grouped, key=lambda pair: (document_order.get(pair[0], len(boundaries)), pair[1]))
    return [grouped[pair] for pair in ordered]


def sentence_spans(passage: str) -> list[str]:
    text = " ".join(passage.split())
    return [text[start:end] for start, end in split_sentences(text)]


def overview_claims(
    groups: object, source_sections: list[list[str]], passages: dict[str, str]
) -> tuple[list[tuple[str, list[str]]], int]:
    """Assemble ordered source-backed groups, one citation per contributing span."""
    if not isinstance(groups, list) or len(groups) > len(source_sections):
        return [], 0
    valid: dict[int, tuple[str, list[str]]] = {}
    seen: set[str] = set()
    for group in groups:
        if not isinstance(group, dict) or set(group) != {"section", "evidence"}:
            continue
        section, evidence = group["section"], group["evidence"]
        if (
            type(section) is not int
            or not 0 <= section < len(source_sections)
            or section in valid
            or not isinstance(evidence, list)
            or not 1 <= len(evidence) <= MAX_SOURCES
        ):
            continue
        allowed = set(source_sections[section])
        facts: list[str] = []
        citations: list[str] = []
        for ref in evidence:
            if not isinstance(ref, dict) or set(ref) != {"source", "sentences"}:
                continue
            source, indices = ref["source"], ref["sentences"]
            if not isinstance(source, str) or source not in allowed or source in citations:
                continue
            spans = sentence_spans(passages[source])
            if (
                not isinstance(indices, list)
                or not 1 <= len(indices) <= 3
                or any(type(index) is not int or not 0 <= index < len(spans) for index in indices)
                or indices != sorted(set(indices))
            ):
                continue
            selected = [spans[index] for index in indices]
            if any(
                len(text) < 15 or not text.rstrip('”’")]').endswith((".", "!", "?", "。", "！", "？"))
                for text in selected
            ):
                continue
            new = [text for text in selected if text.casefold() not in seen]
            if new:
                facts.extend(new)
                citations.append(source)
                seen.update(text.casefold() for text in new)
        if facts:
            valid[section] = ("\n\n".join(facts), citations)
    return [valid[key] for key in sorted(valid)], len(valid)
