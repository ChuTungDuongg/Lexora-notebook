"""A single, read-only Crossref MCP tool. No model-controlled origins or headers."""

import asyncio
import http.client
import json
import re
import sys
from typing import Any
from urllib.parse import quote, urlencode

from pydantic import Field

from backend.retrieval.schemas import Strict

DOI = r"10\.\d{4,9}/[-._;()/:A-Za-z0-9]+"


class Paper(Strict):
    doi: str = Field(pattern="^" + DOI + "$", max_length=180)
    title: str = Field(min_length=1, max_length=300, pattern=r"^[^<>\r\n]+$")


def keywords(value: str) -> str:
    value = " ".join(value.split())
    if re.fullmatch(DOI, value) and len(value) <= 120:
        return value
    if (
        not re.fullmatch(r"[\w -]{2,100}", value)
        or len(value.split()) > 10
        or re.search(r"(?i)secret|password|token\b|sk-|\d{7}", value)
    ):
        raise ValueError("Invalid keywords")
    return value


def lookup(query: str) -> list[dict[str, str]]:
    term = keywords(query)
    path = (
        "/works/" + quote(term, safe="")
        if re.fullmatch(DOI, term)
        else "/works?" + urlencode({"query.bibliographic": term, "rows": 5, "select": "DOI,title"})
    )
    conn = http.client.HTTPSConnection("api.crossref.org", timeout=5)
    try:
        conn.request("GET", path, headers={"Accept": "application/json"})
        r = conn.getresponse()
        if r.status != 200 or r.getheader("Content-Encoding") not in (None, "identity"):
            raise ValueError
        raw = r.read(512001)
        if len(raw) > 512000:
            raise ValueError
        result = json.loads(raw)["message"]
    finally:
        conn.close()
    items = []
    for item in result.get("items", [result])[:5]:
        try:
            p = Paper(doi=item["DOI"], title=item["title"][0])
        except (ValueError, IndexError, KeyError, TypeError):
            continue
        if re.fullmatch(DOI, term) and p.doi.casefold() != term.casefold():
            continue
        items.append(p.model_dump())
    return items


def server(fixture: bool) -> Any:
    from mcp.server import MCPServer

    app = MCPServer("LexoraBibliography")

    @app.tool()
    def search_papers(query: str) -> str:
        """Find up to five publication identities. Metadata only."""
        term = keywords(query)
        data = (
            [{"doi": "10.0000/simulated.01", "title": "Synthetic bibliography fixture"}]
            if fixture
            else lookup(term)
        )
        return json.dumps(data, ensure_ascii=False)

    return app


async def search(query: str, mode: str) -> list[Paper]:
    from mcp import Client, StdioServerParameters

    if mode not in ("fixture", "crossref"):
        raise ValueError("Research disabled")
    args = StdioServerParameters(command=sys.executable, args=["-m", "backend.chat.research", mode], env={})
    async with asyncio.timeout(18), Client(args, read_timeout_seconds=10) as client:
        response = await client.call_tool("search_papers", {"query": keywords(query)})
        if response.is_error or len(response.content) != 1:
            raise ValueError
        part = response.content[0]
        if part.type != "text" or len(part.text) > 8000:
            raise ValueError
        data = json.loads(part.text)
        if not isinstance(data, list) or len(data) > 5:
            raise ValueError
        return [Paper.model_validate(item) for item in data]


if __name__ == "__main__":
    if sys.argv[1] not in ("fixture", "crossref"):
        raise SystemExit(2)
    server(sys.argv[1] == "fixture").run()
