"""Fixed offline operations. Entrypoint only for the restricted job container."""

import base64
import io
import json
import math
import sys
from decimal import Decimal

from PIL import Image, ImageOps


def process(job: dict) -> dict:
    data = job["parameters"]
    if job["task"] == "inspect_image":
        raw = base64.b64decode(data["data"], validate=True)
        if len(raw) > 8388608:
            raise ValueError
        with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP"]) as im:
            if im.width * im.height > 16000000 or getattr(im, "is_animated", False):
                raise ValueError
            normalized = ImageOps.exif_transpose(im).convert("RGBA")
            normalized.thumbnail((2048, 2048))
            clean = Image.new("RGBA", normalized.size)
            clean.paste(normalized)
            output = io.BytesIO()
            clean.save(output, "PNG")
            if output.tell() > 8388608:
                raise ValueError
            return dict(
                width=clean.width, height=clean.height, data=base64.b64encode(output.getvalue()).decode()
            )
    if job["task"] == "compare_metrics":
        if data["unit"] != data["other_unit"]:
            return {"error": "UNIT_MISMATCH"}
        start, end = Decimal(str(data["start"])), Decimal(str(data["end"]))
        if not start.is_finite() or not end.is_finite():
            raise ValueError
        return dict(
            delta=float(end - start),
            percent=float(100 * (end - start) / start) if start else None,
            unit=data["unit"],
        )
    if job["task"] == "simulate_parallel_jobs":
        return {"minutes": data["startup"] + math.ceil(data["jobs"] / data["workers"]) * data["minutes"]}
    if job["task"] == "summarize_table":
        series = data["values"]
        return dict(count=len(series), mean=math.fsum(series) / len(series), unit=data["unit"])
    raise ValueError


if __name__ == "__main__":
    try:
        print(json.dumps(process(json.loads(sys.stdin.buffer.read(12000000))), allow_nan=False))
    except Exception:
        print('{"error":"INVALID_INPUT"}')
