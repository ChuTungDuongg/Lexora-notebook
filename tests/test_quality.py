"""Coverage checks, dictionary and local translation memory."""
from pathlib import Path
from fastapi.testclient import TestClient
import pymupdf as pdf

from songngu.pdf import pages
from songngu import server
from songngu.translation.translator import Translator, _protect, _valid
from test_server import ORIGIN, WRITE, wait_for_book


def test_subscripts_and_phrases():
    texts = ["Closure of patent ductus arteriosus (PDA) occurs as oxygen increases.",
             "Changes in the PVR and closure of the PDA are important for understanding CHDs.",
             "The concentration of PGE₂ falls and Po₂ rises to 32 mm Hg.",
             "A decrease in PGE₁ and PGI₂ was observed."]
    m = Translator(Path(__file__).parent.parent / "models")
    a,b,c,d = m.translate(texts)
    assert "bằng sáng chế" not in a and "ống động mạch" in a and "PDA" in a
    assert "PVR" in b and "PDA" in b and "Changes" not in b
    assert "PGE₂" in c and "Po₂" in c and "32 mm Hg" in c and "concentration" not in c
    assert "PGE₁" in d and "PGI₂" in d and "observed" not in d
    assert not _valid("patent ductus arteriosus", "ống động mạch bằng sáng chế")
    assert _protect("patent ductus arteriosus", True)[1] == {"ZXA":"ống động mạch còn thông"}
    assert m.translate(["Stroke volume", "The stroke volume is low."],
                       terms={"stroke volume":"thể tích tống máu"})[1].lower().startswith("thể tích tống máu")


def test_untranslated_clause():
    assert pages.compare("The report. A long passage in English remains here.",
                         "Báo cáo. A long passage in English remains here.")
    assert not pages.compare("The left lung", "Phổi trái")
    assert not pages.compare("SVC", "SVC")
    assert not pages.compare("A long caption with text. (From Author. This Is A Long Title.)",
                             "Chú thích. (Theo Author. This Is A Long Title.)")


def test_custom_glossary_and_memory_survive_refresh(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "app", server.create_app(server.Settings(tmp_path)))
    with pdf.open() as doc:
        pg=doc.new_page()
        pg.insert_text((50,50),"Stroke volume")
        pg.insert_text((50,150),"Blood pressure")
        data=doc.tobytes()
    with TestClient(server.app,base_url=ORIGIN,headers=WRITE) as client:
        result=client.post("/api/terms", json={"en":"Stroke volume", "vi":"Thể tích tống máu"})
        assert result.json()["stroke volume"]=="Thể tích tống máu"
        key=client.post("/api/import",content=data).json()["id"]
        url=f"/api/books/{key}"
        wait_for_book(client,url)
        page=client.get(url+"/page/1").json()
        assert page["vi"]==["Thể tích tống máu","Huyết áp"]
        client.post(url+"/page/1/edit", json={"index":1,"translation":"Áp lực máu","version":page["version"]}).raise_for_status()
        client.post("/api/terms",json={"en":"Stroke volume","vi":""}).raise_for_status()
        client.post(url+"/refresh").raise_for_status()
        wait_for_book(client,url)
        assert client.get(url+"/page/1").json()["vi"]==["Thể tích nhát bóp","Áp lực máu"]
        assert pages.get_json(tmp_path/key/"memory.json")=={"Blood pressure":"Áp lực máu"}
