"""Token cohorts and verified standard USD rates. No model content in projections."""

from decimal import Decimal
from typing import Any

Row = dict[str, Any]


def price(row: Row) -> Decimal | None:
    if row["is_simulated"]:
        return None
    if row["status"] == "released" and not row["provider_tokens"]:
        return Decimal(0)
    if row["status"] != "settled" or row["input_per_million"] is None:
        return None
    cached = row["cached_input_tokens"]
    source, target = row["provider_input_tokens"], row["provider_output_tokens"]
    if cached is None or source + target != row["provider_tokens"] or not 0 <= cached <= source:
        return None
    value: Decimal = (
        (source - cached) * row["input_per_million"]
        + cached * row["cached_per_million"]
        + target * row["output_per_million"]
    ) / Decimal(1_000_000)
    return value


def totals(rows: list[Row], fields: tuple[str, ...]) -> Row:
    result = {name: sum(r[name] for r in rows) for name in fields}
    regions = [r for r in rows if r["page_number"] is not None]
    pages = {(r["document_version_id"], r["page_number"]) for r in regions}
    done = {
        (r["document_version_id"], r["page_number"])
        for r in regions
        if r["vision_state"] == "completed" and not r["is_simulated"]
    }
    prices = [price(r) for r in rows if not r["is_simulated"]]
    priced = [val for val in prices if val is not None]
    cost = sum(priced, Decimal(0)) if priced else None
    pending = sum(r["status"] in ("held", "dispatched", "unknown") for r in rows if not r["is_simulated"])
    status = (
        ("partial" if len(priced) != len(prices) else "estimated")
        if priced
        else ("pending" if pending else "unavailable")
    )
    hits = result["cache_hits"]
    reviews = sum(r["vision_state"] == "needs_review" for r in regions)
    latency = [r["elapsed_ms"] for r in regions if r["elapsed_ms"] is not None]
    return dict(
        **result,
        operation_count=len(rows),
        unknown_operations=sum(r["status"] == "unknown" for r in rows),
        provider_reported_tokens=result["provider_tokens"],
        unpriced_operations=len(prices) - len(priced),
        pending_operations=pending,
        estimated_cost=str(cost) if cost is not None else None,
        pricing_status=status,
        page_count=len(pages),
        region_count=len({(r["document_version_id"], r["region_id"]) for r in regions}),
        successful_pages=len(done),
        cost_per_page=str(cost / len(done))
        if done and cost is not None and status == "estimated" and len(regions) == len(rows)
        else None,
        failed_count=sum(r["vision_state"] == "failed" for r in regions),
        needs_review=reviews,
        review_rate=reviews / len(regions) if regions else None,
        avg_latency_ms=sum(latency) / len(latency) if latency else None,
        cache_hit_rate=hits / (len(regions) + hits) if regions else None,
        cached_input_tokens=sum(r["cached_input_tokens"] for r in regions)
        if regions and all(r["cached_input_tokens"] is not None for r in regions)
        else None,
        image_tokens=sum(r["image_tokens"] for r in regions)
        if regions and all(r["image_tokens"] is not None for r in regions)
        else None,
        mock_call_count=sum(r["call_count"] for r in rows if r["is_simulated"]),
        real_call_count=sum(r["call_count"] for r in rows if not r["is_simulated"]),
    )


def services(rows: list[Row], fields: tuple[str, ...], by_plan: bool = False) -> list[Row]:
    groups: dict[tuple[Any, ...], list[Row]] = {}
    for row in rows:
        key = (row["operation_type"], bool(row["is_simulated"]), row["plan_code"] if by_plan else None)
        groups.setdefault(key, []).append(row)
    return [
        dict(
            service=name, is_simulated=mock, **({"plan_code": plan} if plan else {}), **totals(group, fields)
        )
        for (name, mock, plan), group in groups.items()
    ]
