"""Resolve and render quantitative statements from authorized table cells."""

from dataclasses import dataclass
from fractions import Fraction
from typing import Literal

from pydantic import Field

from backend.retrieval.schemas import Identifier, Strict

from .quantities import TableCell, compare, describe, rc3_quantities, same_quantity, table_cells
from .store import Row


class CellReference(Strict):
    source: Identifier
    column: int = Field(ge=1, le=15)


class Operand(Strict):
    source: Identifier
    column: int | None = Field(default=None, ge=1, le=15)
    # Accept replies already in flight during a candidate restart.
    amount: str | None = Field(default=None, min_length=1, max_length=40)


class Calculation(Strict):
    operation: Literal["difference", "percent_change"]
    baseline: Operand
    comparison: Operand


@dataclass(frozen=True)
class Display:
    cells: tuple[tuple[str, int], ...]
    base: str
    operation: str = ""
    change: str = ""
    operands: tuple[TableCell, TableCell] | None = None


def compact(
    claims: list[tuple[str, list[str]]], displays: dict[int, Display], *, english: bool, table: bool = False,
) -> list[tuple[str, list[str]]]:
    comparisons: dict[tuple[tuple[str, int], ...], list[tuple[int, Display]]] = {}
    for index, display in displays.items():
        if display.operation:
            comparisons.setdefault(display.cells, []).append((index, display))
    drop = set()
    used_facts = set()
    tables: dict[tuple[str, str], list[tuple[int, str, str, str, str, str, str]]] = {}
    for group in comparisons.values():
        first_index, first = group[0]
        facts = [i for i, fact in displays.items()
                 if not fact.operation and i not in used_facts and set(fact.cells) <= set(first.cells)]
        used_facts.update(facts)
        anchor = min([first_index, *facts])
        drop.update(i for i, _ in group)
        drop.update(facts)
        drop.discard(anchor)
        changes = dict.fromkeys(display.change for _, display in group)
        change = ", ".join(changes)
        label = "Change" if english else "Thay đổi"
        claims[anchor] = (f"{first.base}. {label} {change}.", claims[first_index][1])
        if table and first.operands:
            before, after = first.operands
            row = (before.header, before.row, after.row, before.value, after.value, change)
            # The Markdown table grammar treats pipes and line breaks as structural.
            # Keep complex source labels in their verified prose form.
            if all(not set(value).intersection("|\r\n`[]*~<>") for value in row):
                group_key = (first.cells[0][0], first.cells[1][0])
                tables.setdefault(group_key, []).append((anchor, *row))
    for rows in tables.values():
        anchor = min(row[0] for row in rows)
        sources = claims[anchor][1]
        before, after = rows[0][2:4]
        headers = ("Metric" if english else "Chỉ tiêu", before, after,
                   "Change" if english else "Mức thay đổi")
        values = [(metric, start, end, change) for _, metric, _, _, start, end, change in rows]
        claims[anchor] = ("\n".join(
            "| " + " | ".join(row) + " |" for row in [headers, ("---", "---:", "---:", "---:"), *values]
        ), sources)
        drop.update(index for index, *_ in rows if index != anchor)
    return [claim for index, claim in enumerate(claims) if index not in drop]


def _cell(operand: Operand, rows: dict[str, dict[int, TableCell]]) -> TableCell | None:
    candidates = rows.get(operand.source, {})
    if operand.column is not None:
        return candidates.get(operand.column) if operand.amount is None else None
    parsed = rc3_quantities(operand.amount or "")
    matches = [cell for cell in candidates.values()
               if len(parsed) == 1 and same_quantity(cell.quantity, parsed[0])]
    return matches[0] if len(matches) == 1 else None


def _column_key(hit: Row, cell: TableCell) -> tuple:
    parts = hit["excerpt"].split(" | ")
    header_count = len(parts) // 2
    headers = tuple(" ".join(part.casefold().split()) for part in parts[1:header_count + 1])
    blocks = list(dict.fromkeys(span["block_id"] for span in hit.get("spans", ())))
    # Linked rows on the same page refer to the same physical header blocks.
    header_blocks = tuple(blocks[1:header_count + 1]) if len(blocks) == len(parts) else ()
    return hit.get("document_version_id"), hit.get("page_number"), headers, header_blocks, cell.column


def _signed(value: Fraction) -> str:
    sign = "+" if value > 0 else "−" if value < 0 else ""
    magnitude = abs(value)
    # Decimal division by hand preserves terminating decimals exactly.
    whole, remainder = divmod(magnitude.numerator, magnitude.denominator)
    digits = []
    while remainder and len(digits) < 12:
        digit, remainder = divmod(remainder * 10, magnitude.denominator)
        digits.append(str(digit))
    if remainder:
        return f"{sign}({magnitude})"
    return f"{sign}{whole}" + ("." + "".join(digits) if digits else "")


def render(
    text: str, references: list[CellReference], calculation: Calculation | None,
    tables: dict[str, Row], *, english: bool,
) -> tuple[str, list[str], Row | None, Display | None]:
    """Return source-authored facts or a signed, server-computed comparison."""
    rows = {source: table_cells(hit["excerpt"]) for source, hit in tables.items()}
    details = dict(comparison=calculation.operation if calculation else "direct_or_equivalent",
                   evidence_ids=list(rows))
    if calculation is None:
        if not references:
            return "", [], dict(details, code="TABLE_CELL_REFERENCE_REQUIRED"), None
        facts = []
        for ref in references:
            cell = rows.get(ref.source, {}).get(ref.column)
            if cell is None:
                return "", [], dict(details, code="TABLE_CELL_NOT_CITED"), None
            facts.append(f"{cell.row} · {cell.header} = {cell.value}")
        body = "\n".join(dict.fromkeys(facts))
        return body, list(dict.fromkeys(ref.source for ref in references)), None, Display(
            tuple((ref.source, ref.column) for ref in references), body,
        )
    if references:
        return "", [], dict(details, code="MIXED_TABLE_OPERATIONS"), None
    baseline, comparison = calculation.baseline, calculation.comparison
    before, after = _cell(baseline, rows), _cell(comparison, rows)
    if before is None or after is None:
        operand = baseline if before is None else comparison
        code = "OPERAND_NOT_CITED" if operand.source not in rows else "AMBIGUOUS_OR_UNSUPPORTED_OPERAND"
        return "", [], dict(details, code=code, operand="baseline" if before is None else "comparison"), None
    operands = (before.quantity, after.quantity)
    details["operands"] = list(map(describe, operands))
    if baseline.source == comparison.source:
        code = "REPEATED_OPERAND" if before == after else "DIFFERENT_TABLE_COLUMNS"
        return "", [], dict(details, code=code), None
    if _column_key(tables[baseline.source], before) != _column_key(tables[comparison.source], after):
        return "", [], dict(details, code="DIFFERENT_TABLE_COLUMNS"), None
    result, error = compare(*operands, calculation.operation)
    if result is None:
        return "", [], dict(details, code=error), None
    # Legacy responses asserted their own result. Reject incorrect arithmetic,
    # then replace the prose so it cannot change the metric or direction.
    if baseline.amount is not None or comparison.amount is not None:
        claimed = rc3_quantities(text)
        if not any(same_quantity(amount, result) for amount in claimed):
            return "", [], dict(details, code="CALCULATION_RESULT_MISMATCH", expected=describe(result),
                                values=list(map(describe, claimed[:12]))), None
    unit, value, _ = result
    assert isinstance(value, Fraction)
    unit = "$" if unit in ("dollar", "dollars", "đô la") else unit
    change = _signed(value)
    if unit:
        change += f" {unit}"
    base = f"{before.header} · {before.row} ({before.value}) → {after.row} ({after.value})"
    label = "Change" if english else "Thay đổi"
    display = Display(((baseline.source, before.column), (comparison.source, after.column)),
                      base, calculation.operation, change, (before, after))
    return f"{base}. {label} {change}.", [baseline.source, comparison.source], None, display
