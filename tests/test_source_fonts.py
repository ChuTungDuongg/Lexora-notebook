"""Synthetic Unicode faces for both PDF and local font selection."""
from io import BytesIO

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
import pymupdf as fitz
import pytest

from songngu.pdf import source_fonts


def make_font(letters="Sample chữ Việt", permissions=0):
    font = FontBuilder(1000, isTTF=True)
    chars = {ord(c): f"uni{ord(c):04X}" for c in sorted(set(letters))}
    glyphs = [".notdef", *chars.values()]
    font.setupGlyphOrder(glyphs)
    font.setupCharacterMap(chars)
    pen = TTGlyphPen(None)
    pen.moveTo((0, 0))
    pen.lineTo((300, 0))
    pen.lineTo((250, 600))
    pen.closePath()
    shape = pen.glyph()
    font.setupGlyf({n: shape for n in glyphs})
    font.setupHorizontalMetrics({n: (500, 0) for n in glyphs})
    font.setupHorizontalHeader(ascent=800, descent=-200)
    font.setupNameTable({"familyName": "Test Face", "styleName": "Regular",
                         "fullName": "Test Face", "psName": "TestFace"})
    font.setupOS2(fsType=permissions)
    font.setupPost()
    out = BytesIO()
    font.save(out)
    return out.getvalue()


@pytest.fixture
def page(monkeypatch, tmp_path):
    monkeypatch.setattr(source_fonts, "_directories", lambda: [tmp_path])
    source_fonts._installed.cache_clear()
    with fitz.open() as doc:
        yield doc.new_page()
    source_fonts._installed.cache_clear()


def test_prefers_exact_embedded_face_and_reuses_buffer(page, tmp_path):
    (tmp_path / "local.ttf").write_bytes(make_font())
    page.insert_font(fontname="Original", fontbuffer=make_font(permissions=8))
    page.insert_text((20, 40), "Sample", fontname="Original")
    style = page.get_text("dict")["blocks"][0]["lines"][0]["spans"][0]
    selector = source_fonts.SourceFonts(page)
    path, face = selector.match(style, "chữ Việt")
    assert path.stem.startswith("Embedded") and path.stem.isalnum()
    assert selector.match(style, "Việt")[1] is face
    page.insert_font(fontname=path.stem, fontbuffer=face.buffer)
    page.insert_text((20, 90), "chữ Việt", fontname=path.stem)
    page.parent.subset_fonts()
    with fitz.open(stream=page.parent.tobytes()) as result:
        assert "chữ Việt" in result[0].get_text()


def test_incomplete_embedded_font_uses_only_exact_installed_face(page, tmp_path):
    page.insert_font(fontname="Original", fontbuffer=make_font("Sample"))
    local = tmp_path / "arbitrary-file-name.ttf"
    local.write_bytes(make_font())
    selector = source_fonts.SourceFonts(page)
    path, _ = selector.match({"font": "AABBCC+TestFace"}, "chữ Việt")
    assert path == local
    assert selector.match({"font": "TestFace"}, "chữ Việt ✗") is None
    assert selector.match({"font": "TestFace-Bold"}, "Việt") is None
    assert selector.match({"font": "TestFace", "flags": fitz.TEXT_FONT_ITALIC}, "Việt") is None
    assert selector.match({"font": "TestFace", "flags": fitz.TEXT_FONT_BOLD}, "Việt") is None


def test_same_name_subsets_are_checked_individually(page):
    page.insert_font(fontname="First", fontbuffer=make_font("Sample"))
    page.insert_font(fontname="Second", fontbuffer=make_font("Việt"))
    selector = source_fonts.SourceFonts(page)
    first, _ = selector.match({"font": "TestFace"}, "Sample")
    second, _ = selector.match({"font": "TestFace"}, "Việt")
    assert first != second
    assert selector.match({"font": "TestFace"}, "SampleViệt") is None


@pytest.mark.parametrize("permissions", [2, 4, 256, 512])
def test_unusable_embedding_permissions_fall_back(page, tmp_path, permissions):
    data = make_font(permissions=permissions)
    page.insert_font(fontname="Original", fontbuffer=data)
    (tmp_path / "restricted.ttf").write_bytes(data)
    assert source_fonts.SourceFonts(page).match({"font": "TestFace"}, "Việt") is None
