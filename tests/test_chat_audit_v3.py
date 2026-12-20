"""Isolated audit regressions. These checks require no corpus."""

from PIL import Image, ImageDraw

from scripts.chat_audit_v3 import concerns, grams, numeric, review_image


def test_lexical_normalization():
    assert grams("Cột 2, có 15.") == grams("Cot 3 co 9")


def test_image_measures_pixels(tmp_path):
    im = Image.new("RGB", (560, 310), "white")
    draw = ImageDraw.Draw(im)
    draw.rectangle((4, 12, 8, 18), fill="blue")
    draw.rectangle((30, 0, 44, 18), fill="blue")
    draw.text((35, 240), "AB12", fill="black", font_size=37)
    path = tmp_path / "fake.png"
    im.save(path)
    reference = {"count": 2, "tallest": 2, "label": "AB12"}
    assert review_image(path, reference)
    assert not review_image(path, {**reference, "tallest": 1})
    assert not review_image(path, {**reference, "label": "AX12"})


def test_reference_mismatch():
    x = dict(group=6, feature="label", turns=["Đọc mã trên ảnh thứ hai."])
    y = dict(images=[{}], regions=[])
    assert "second_image_missing" in concerns(x, y)
    assert not concerns(x, {**y, "images": [{}, {}]})


def test_tool_sequence():
    x = dict(
        group=7, feature="approve_lookup", turns=["Phản biện, nếu cần tìm hỏi trước.", "Chỉ xét lập luận."]
    )
    y = dict(images=[], regions=[])
    assert "no_express_permission_in_dialogue" in concerns(x, y)
    assert "no_express_permission_in_dialogue" not in concerns(
        {**x, "turns": [x["turns"][0], "Mình đồng ý tra cứu."]}, y
    )


def test_numeric_independent():
    assert numeric("simulate_parallel_jobs", dict(jobs=9, workers=4, startup=1, minutes=2)) == dict(minutes=7)
    assert numeric("summarize_table", dict(values=[3, 4, 11])) == dict(mean=6, count=3)
    assert numeric("compare_metrics", dict(start=40, end=30)) == dict(percent=-25, delta=-10)
