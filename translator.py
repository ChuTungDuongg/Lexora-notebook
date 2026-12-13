"""Offline English to Vietnamese translation using a local CTranslate2 model."""

from __future__ import annotations

import os
from collections import Counter
from pathlib import Path
import re
import unicodedata



_LABELS = {
    "chapter": "Chương", "table": "Bảng", "figure": "Hình", "fig": "Hình",
    "box": "Hộp", "part": "Phần", "appendix": "Phụ lục", "section": "Mục",
    "page": "Trang", "example": "Ví dụ", "exercise": "Bài tập",
}
# Short captions and standalone labels can be ambiguous without their images.
# Keep exact matches separate from free prose and avoid replacing substrings.
_TERMS = {
    **_LABELS,
    "abstract": "Tóm tắt", "table of contents": "Mục lục", "contents": "Mục lục",
    "index": "Chỉ mục", "preface": "Lời nói đầu", "foreword": "Lời tựa",
    "acknowledgments": "Lời cảm ơn", "acknowledgements": "Lời cảm ơn",
    "introduction": "Giới thiệu", "references": "Tài liệu tham khảo",
    "bibliography": "Thư mục tài liệu tham khảo", "summary": "Tóm tắt",
    "conclusion": "Kết luận", "conclusions": "Kết luận", "glossary": "Bảng thuật ngữ",
    "results": "Kết quả", "methods": "Phương pháp", "discussion": "Bàn luận",
    "key points": "Ý chính", "key words": "Từ khóa", "keywords": "Từ khóa",
    "left": "Trái", "right": "Phải", "lateral view": "Tư thế nghiêng",
    "supine": "Nằm ngửa", "prone": "Nằm sấp",
    "anterior": "Phía trước", "posterior": "Phía sau", "axial": "Mặt cắt ngang",
    "coronal": "Mặt phẳng trán", "sagittal": "Mặt phẳng đứng dọc",
    "x-ray": "X-quang", "x-rays": "Tia X", "chest x-ray": "X-quang ngực",
    "radiology": "Chẩn đoán hình ảnh", "radiography": "Chụp X-quang",
    "medical imaging": "Chẩn đoán hình ảnh", "ultrasound": "Siêu âm",
    "computed tomography": "Chụp cắt lớp vi tính",
    "magnetic resonance imaging": "Chụp cộng hưởng từ",
    "imaging modalities": "Các phương thức chẩn đoán hình ảnh",
    "color perception": "Cảm nhận màu sắc", "seeing color": "Cảm nhận màu sắc",
    "wavelength": "Bước sóng", "refraction": "Khúc xạ",
    "infrared": "Hồng ngoại", "ultraviolet": "Tử ngoại",
    "outline": "Dàn ý", "pathophysiology": "Sinh lý bệnh",
    "fetal circulation": "Tuần hoàn thai nhi",
    "perinatal circulation": "Tuần hoàn chu sinh",
    "fetal and perinatal circulation": "Tuần hoàn thai nhi và chu sinh",
    "cardiac output": "Cung lượng tim", "fetal cardiac output": "Cung lượng tim thai",
    "stroke volume": "Thể tích nhát bóp", "ventricular output": "Cung lượng thất",
    "vascular resistance": "Sức cản mạch máu",
    "pulmonary vascular resistance": "Sức cản mạch phổi",
    "pulmonary arterial mean pressure": "Áp lực động mạch phổi trung bình",
    "mean pulmonary arterial pressure": "Áp lực động mạch phổi trung bình",
    "pulmonary artery pressure": "Áp lực động mạch phổi",
    "pulmonary blood flow": "Lưu lượng máu phổi",
    "weeks": "Tuần", "week": "Tuần", "birth": "Lúc sinh",
    "premature newborns": "Trẻ sơ sinh non tháng",
    "premature infants": "Trẻ sinh non",
    "circulation": "Tuần hoàn",
    "systemic vascular resistance": "Sức cản mạch hệ thống",
    "total pulmonary resistance": "Tổng sức cản phổi",
    "ductus arteriosus": "Ống động mạch", "ductus arterious": "Ống động mạch",
    "ductus venosus": "Ống tĩnh mạch", "foramen ovale": "Lỗ bầu dục",
    "sphincter": "Cơ thắt", "descending aorta": "Động mạch chủ xuống",
    "ascending aorta": "Động mạch chủ lên", "portal vein": "Tĩnh mạch cửa",
    "pulmonary artery": "Động mạch phổi", "pulmonary vein": "Tĩnh mạch phổi",
    "umbilical artery": "Động mạch rốn", "umbilical vein": "Tĩnh mạch rốn",
    "age (yr)": "Tuổi (năm)",
    "changes in circulation after birth": "Thay đổi tuần hoàn sau sinh",
    "dimensions of cardiac chambers": "Kích thước các buồng tim",
    "course of fetal circulation": "Đường đi của máu trong tuần hoàn thai nhi",
    "patent ductus arteriosus": "Còn ống động mạch",
    "reopening of a constricted ductus": "Mở lại ống động mạch đã co thắt",
    "left ventricle": "Thất trái", "right ventricle": "Thất phải",
    "left atrium": "Nhĩ trái", "right atrium": "Nhĩ phải",
    "coronary circulation": "Tuần hoàn vành",
    "congenital heart disease": "Bệnh tim bẩm sinh",
    "pulmonary hypertension": "Tăng áp phổi",
    "blood pressure": "Huyết áp", "heart rate": "Nhịp tim",
    "pleural effusion": "Tràn dịch màng phổi",
    "pneumothorax": "Tràn khí màng phổi",
    "air bronchogram": "Dấu phế quản hơi",
    "ground-glass opacity": "Hình ảnh kính mờ",
    "differential diagnosis": "Chẩn đoán phân biệt",
    "clinical manifestations": "Biểu hiện lâm sàng",
    "clinical presentation": "Biểu hiện lâm sàng",
    "past medical history": "Tiền sử bệnh",
    "physical examination": "Khám thực thể",
    "diagnostic imaging": "Chẩn đoán hình ảnh",
}
_GENERAL_MEDICAL_TERMS = {
    "chief complaint": "lý do vào viện", "history of present illness": "bệnh sử",
    "family history": "tiền sử gia đình", "review of systems": "hỏi bệnh theo cơ quan",
    "vital signs": "dấu hiệu sinh tồn", "clinical course": "diễn biến lâm sàng",
    "laboratory findings": "kết quả xét nghiệm", "risk factor": "yếu tố nguy cơ",
    "adverse event": "biến cố bất lợi", "adverse drug reaction": "phản ứng có hại của thuốc",
    "contraindications": "chống chỉ định", "route of administration": "đường dùng",
    "half-life": "thời gian bán thải", "renal clearance": "độ thanh thải qua thận",
    "acute kidney injury": "tổn thương thận cấp", "chronic kidney disease": "bệnh thận mạn",
    "glomerular filtration rate": "mức lọc cầu thận", "respiratory failure": "suy hô hấp",
    "arterial blood gas": "khí máu động mạch", "oxygen saturation": "độ bão hòa oxy",
    "shortness of breath": "khó thở", "loss of consciousness": "mất ý thức",
    "afebrile": "không sốt", "asymptomatic": "không có triệu chứng",
    "informed consent": "đồng ý sau khi được cung cấp đầy đủ thông tin",
    "confidence interval": "khoảng tin cậy", "relative risk": "nguy cơ tương đối",
    "odds ratio": "tỷ số chênh", "hazard ratio": "tỷ số nguy cơ",
    "randomized controlled trial": "thử nghiệm ngẫu nhiên có đối chứng",
    "case-control study": "nghiên cứu bệnh chứng", "cohort study": "nghiên cứu đoàn hệ",
    "all-cause mortality": "tử vong do mọi nguyên nhân", "loss to follow-up": "mất theo dõi",
    "sensitivity": "độ nhạy", "specificity": "độ đặc hiệu", "prevalence": "tỷ lệ hiện mắc",
    "incidence": "tỷ lệ mới mắc", "follow-up": "theo dõi", "case report": "báo cáo ca bệnh",
    "complete blood count": "công thức máu", "white blood cell count": "số lượng bạch cầu",
    "platelet count": "số lượng tiểu cầu", "serum creatinine": "creatinin huyết thanh",
    "estimated glomerular filtration rate": "mức lọc cầu thận ước tính",
    "urine output": "lượng nước tiểu", "urinary tract infection": "nhiễm trùng đường tiết niệu",
    "acute respiratory distress syndrome": "hội chứng suy hô hấp cấp tiến triển",
    "acute respiratory failure": "suy hô hấp cấp",
    "chronic obstructive pulmonary disease": "bệnh phổi tắc nghẽn mạn tính",
    "pulmonary embolism": "thuyên tắc phổi", "deep vein thrombosis": "huyết khối tĩnh mạch sâu",
    "blood glucose": "đường huyết", "fasting blood glucose": "đường huyết lúc đói",
    "diabetes mellitus": "đái tháo đường", "body mass index": "chỉ số khối cơ thể",
    "gastrointestinal bleeding": "xuất huyết tiêu hóa", "liver failure": "suy gan",
    "intracranial pressure": "áp lực nội sọ", "ischemic stroke": "đột quỵ thiếu máu não",
    "cerebrospinal fluid": "dịch não tủy", "spinal cord": "tủy sống",
    "central nervous system": "hệ thần kinh trung ương",
    "lymph node": "hạch bạch huyết", "overall survival": "thời gian sống thêm toàn bộ",
    "progression-free survival": "thời gian sống thêm không tiến triển",
    "gestational age": "tuổi thai", "birth weight": "cân nặng lúc sinh",
    "drug interaction": "tương tác thuốc", "loading dose": "liều nạp",
    "maintenance dose": "liều duy trì", "maximum daily dose": "liều tối đa hằng ngày",
    "intravenous infusion": "truyền tĩnh mạch", "intravenous injection": "tiêm tĩnh mạch",
    "intravenous": "đường tĩnh mạch",
    "intramuscular injection": "tiêm bắp", "subcutaneous injection": "tiêm dưới da",
    "positive predictive value": "giá trị dự báo dương tính",
    "negative predictive value": "giá trị dự báo âm tính",
    "sensitivity and specificity": "độ nhạy và độ đặc hiệu",
    "statistical significance": "ý nghĩa thống kê", "standard deviation": "độ lệch chuẩn",
    "inclusion criteria": "tiêu chuẩn chọn vào", "exclusion criteria": "tiêu chuẩn loại trừ",
    "primary outcome": "kết cục chính", "secondary outcome": "kết cục phụ",
    "arterial oxygen saturation": "độ bão hòa oxy máu động mạch",
    "blood oxygen saturation": "độ bão hòa oxy trong máu",
    "follow-up period": "thời gian theo dõi", "incidence rate": "tỷ suất mới mắc",
    "cumulative incidence": "tỷ lệ mới mắc tích lũy", "point prevalence": "tỷ lệ hiện mắc tại một thời điểm",
    "randomised controlled trial": "thử nghiệm ngẫu nhiên có đối chứng",
}
_CARDIAC_TERMS = {
    "patent ductus arteriosus": "ống động mạch còn thông",
    "closure of patent ductus arteriosus": "sự đóng ống động mạch còn thông",
    "closure of the pda": "quá trình đóng PDA",
    "near or at full term": "khi thai gần đủ tháng hoặc đủ tháng",
    "lung collapse": "xẹp phổi",
    "patency": "tình trạng còn thông",
    "ductus arteriosus patency": "sự thông thương của ống động mạch",
    "atrial septal defect": "thông liên nhĩ",
    "ventricular septal defect": "thông liên thất",
    "congestive heart failure": "suy tim sung huyết",
    "heart failure": "suy tim",
    "congenital heart disease": "bệnh tim bẩm sinh",
    "coarctation of the aorta": "hẹp eo động mạch chủ",
    "left-to-right shunt": "luồng thông trái – phải",
    "right-to-left shunt": "luồng thông phải – trái",
    "crista dividens": "crista dividens",
    "stroke volume": "thể tích nhát bóp",
    "combined ventricular output": "tổng cung lượng hai thất",
    "ventricular output": "cung lượng thất",
    "oxygen tension": "phân áp oxy",
    "site of gas exchange": "vị trí trao đổi khí",
    "low compliance": "độ giãn nở thấp",
    "natural history": "diễn tiến tự nhiên",
    "ductal tissue": "mô ống động mạch",
    "ductal tissues": "mô ống động mạch",
    "ductal smooth muscle": "cơ trơn ống động mạch",
    "ductal closure": "sự đóng ống động mạch",
    "medial layer": "lớp áo giữa",
    "pulmonary atresia": "teo động mạch phổi",
    "vagal stimulation": "kích thích dây thần kinh phế vị",
    "hypoxia": "thiếu oxy",
    "hyaline membrane disease": "bệnh màng trong",
    "pulmonary hypertension": "tăng áp phổi",
    "ductus arteriosus": "ống động mạch",
    "functional closure": "sự đóng về mặt chức năng",
    "anatomic closure": "sự đóng về mặt giải phẫu",
    "chamber or vessel": "buồng tim hoặc mạch máu",
    "intravascular shading": "độ đậm nhạt trong lòng mạch",
    "lightest shading": "vùng nhạt màu nhất",
}
_JOINER = r"[\s‐‑‒–-]+"


def _phrase_key(s):
    return re.sub(_JOINER, " ", s.casefold()).strip()


def _phrases(entries):
    # Text extracted from PDFs can use spaces, hyphens or nonbreaking hyphens.
    normalized = {_phrase_key(k): v for k, v in entries.items() if _phrase_key(k)}
    ordered = sorted(normalized, key=len, reverse=True)
    options = [_JOINER.join(map(re.escape, key.split())) for key in ordered]
    return re.compile(r"(?<!\w)(?:" + "|".join(options) + r")(?!\w)", re.I), normalized


_PLURAL_TERMS = {
    term + "s": _GENERAL_MEDICAL_TERMS[term] for term in (
        "risk factor", "adverse event", "adverse drug reaction", "drug interaction",
        "confidence interval", "randomized controlled trial", "randomised controlled trial",
        "case report", "lymph node", "primary outcome", "secondary outcome",
        "intravenous infusion", "intravenous injection", "intramuscular injection", "subcutaneous injection",
    )
}
_PLURAL_TERMS.update({"case-control studies": "nghiên cứu bệnh chứng", "cohort studies": "nghiên cứu đoàn hệ"})
# Keep ambiguous labels out of free prose (e.g. an angle of incidence or sensitivity to light).
_HEADINGS_ONLY = {"incidence", "specificity", "sensitivity", "prevalence", "half-life", "follow-up"}
_GENERAL_PROSE = {**{k: v for k, v in _GENERAL_MEDICAL_TERMS.items() if k not in _HEADINGS_ONLY},
                  **_PLURAL_TERMS}
_GENERAL_PHRASES = _phrases(_GENERAL_PROSE)
_CARDIAC_PHRASES = _phrases({**_GENERAL_PROSE, **_CARDIAC_TERMS})
_HEADING_TERMS = {
    _phrase_key(k): v[:1].upper() + v[1:]
    for k, v in {**_GENERAL_MEDICAL_TERMS, **_PLURAL_TERMS, **_TERMS}.items()
}
_CONDITIONS = re.compile("|".join(re.escape(_GENERAL_MEDICAL_TERMS[term]) for term in (
    "acute kidney injury", "chronic kidney disease", "acute respiratory failure", "respiratory failure",
    "shortness of breath", "loss of consciousness", "pulmonary embolism", "deep vein thrombosis",
    "chronic obstructive pulmonary disease", "acute respiratory distress syndrome", "diabetes mellitus",
    "gastrointestinal bleeding", "liver failure", "ischemic stroke", "urinary tract infection",
    "adverse event", "adverse drug reaction",
)), re.I)


def _clinical_style(source, vi):
    """Resolve literal constructions only when both English and Vietnamese agree."""
    if re.search(r"\bdeveloped\b", source, re.I):
        vi = re.sub(r"\b(?:đã )?phát triển ", lambda m: "bị " if _CONDITIONS.match(vi, m.end())
                    else m[0], vi, flags=re.I)
    if re.search(r"\b(?:afebrile|asymptomatic)\b", source, re.I):
        vi = re.sub(r" (?:là|đã) (?=không (?:sốt|có triệu chứng)\b)", " ", vi)
    if re.search(r"\b(?:patients?|subjects?) (?:developed|reported)\b", source, re.I):
        def onset(m):
            if not _CONDITIONS.match(vi, m.end()):
                return m[0]
            verb = "bị" if m[2].lower() == "phát triển" else "cho biết có"
            return f"{m[1]} {verb} "
        vi = re.sub(r"\b(bệnh nhân|người bệnh) (phát triển|báo cáo) ", onset, vi, flags=re.I)
    if re.search(r"%\s+confidence intervals?\b", source, re.I):
        vi = re.sub(r"(\d+(?:[.,]\d+)?\s*%)\s+khoảng tin cậy",
                    lambda m: ("khoảng" if m.start() else "Khoảng") + " tin cậy " + m[1], vi, flags=re.I)
    if re.match(r"absence of\b", source, re.I):
        vi = re.sub(r"^sự vắng mặt của ", "Không có ", vi, flags=re.I)
    return vi

# Keep each complete measurement together, including the denominator of a
# weight-based dose, ranges, scientific notation and units with superscripts.
_NUMBER = r"(?:\d+(?:[.,]\d+)?|[.,]\d+)"
_MEASUREMENT = re.compile(
    rf"(?<![\w.,])(?:(?:[<>]=?|[≤≥±−-])\s*)?{_NUMBER}"
    rf"(?:\s*[–-]\s*{_NUMBER})?(?:\s*[×x]\s*10(?:\^[-−]?\d+|⁻?[⁰¹²³⁴-⁹]+))?"
    r"\s*(?:%|°\s?[CF]|mm\s?Hg|cmH[₂2]O|bpm|IU|mEq|[μµmn]?mol|(?:[pμµnmk]|mc)?g|"
    r"[μµmd]?[lL]|[μµmcn]?m[²³]?|k?Pa|m?Gy|m?Sv|/L)"
    r"(?:\s*/\s*(?:kg|[md]?[lL]|h|min|s|m[²³]|1[.,]73\s?m²|day|week|hour|minute|ngày|tuần|giờ|phút))*(?!\w)"
)
_SCIENTIFIC = re.compile(
    _MEASUREMENT.pattern + "|" +
    r"(?<![A-Za-z])(?:[A-Za-z]+[₀-₉⁰¹²³⁴-⁹⁻]+[A-Za-z₀-₉]*|"
    r"mm\s?Hg|cmH₂O|(?:μg|µg|mg|mL|ml|mmol|μmol|ng|mEq|mcg)(?:/(?:kg|L|dL|mL|h|min))*|"
    r"(?:SVC|IVC|RV|LV|RA|LA|PA|PV|VSD|PDA|SVR|PVR|CHF|CHD|PPHN|ECG|EKG|"
    r"AKI|CKD|GFR|eGFR|CBC|ARDS|COPD|DVT|ICU|BMI|HbA1c|LVEF|HDL|LDL|CRP|TSH|"
    r"IV|MRI|CT|PCR|DNA|RNA|HIV|COX\d*|PGE?\d*|SpO2|PaO2|PaCO2|PO2|CO2|O2)s?)(?!\w)"
)
_CODE = re.compile(r"\bZX[A-Z]+\b")
_PER_TIME = {"day": "ngày", "week": "tuần", "hour": "giờ", "minute": "phút"}


def _localize_unit(text):
    return re.sub(r"(/\s*)(day|week|hour|minute)\b", lambda m: m[1] + _PER_TIME[m[2]], text)


def _measurements(text):
    return [re.sub(r"\s", "", _localize_unit(m[0])).replace(",", ".").replace("µ", "μ")
            for m in _MEASUREMENT.finditer(text)]


def _protect(text, cardiac, glossary=None):
    """Shield symbols SentencePiece would flatten (e.g. O₂), and verify each occurrence."""
    if _CODE.search(text):
        return text, {}
    codes = {}

    def code(value):
        i = len(codes)
        key = "ZX" + ("Z" * (i // 26)) + chr(65 + i % 26)
        codes[key] = value
        return key

    pattern, terms = glossary or (_CARDIAC_PHRASES if cardiac else _GENERAL_PHRASES)
    text = pattern.sub(lambda m: code(terms[_phrase_key(m[0])]), text)
    return _SCIENTIFIC.sub(lambda m: code(_localize_unit(m[0])), text), codes


def _term(source, depth=0):
    if depth > 3:
        return None
    key = _phrase_key(source)
    key = re.sub(r"\s([av])\.$", lambda m: " artery" if m[1] == "a" else " vein", key)
    if key in _HEADING_TERMS:
        return _HEADING_TERMS[key]
    if source.endswith((".", ":")) and (base := _term(source[:-1], depth + 1)):
        return base + source[-1]
    if unit := re.fullmatch(r"(.+) (\([^()]+\)|\d{1,5})", source):
        if base := _term(unit[1], depth + 1):
            return base + " " + unit[2]
    for pattern, prefix in ((r"(?:an )?introduction to ", "Giới thiệu "),
                            (r"course of ", "Đường đi của "), (r"closure of (?:the )?", "Đóng ")):
        if subject := re.fullmatch(pattern + "(.+)", key):
            if subject[1] in _HEADING_TERMS:
                return prefix + _HEADING_TERMS[subject[1]].lower()
    if " and " in key:
        first, second = key.split(" and ", 1)
        if first in _HEADING_TERMS and second in _HEADING_TERMS:
            return _HEADING_TERMS[first] + " và " + _HEADING_TERMS[second].lower()
_MONTHS = "January February March April May June July August September October November December".split()
_MONTH_NAMES = ["Một", "Hai", "Ba", "Tư", "Năm", "Sáu", "Bảy", "Tám", "Chín", "Mười", "Mười một", "Mười hai"]
_ACRONYMS = frozenset(
    "MRI CT PET SPECT HIV AIDS ECG EKG EEG DNA RNA PCR WHO US USA EU UK UN "
    "API HTML CSS PDF HTTP HTTPS CPU GPU AI ML RGB UV IR GDP USD ISBN DOI "
    "AKI CKD GFR CBC ARDS COPD DVT ICU BMI LVEF HDL LDL CRP TSH "
    "SVC IVC RV LV RA LA PA PV VSD PDA SVR PVR CHF CHD PPHN COX PG PGE PGI PO IV".split()
)
_CAPTION = re.compile(
    rf"^({'|'.join(_LABELS)})\.?\s+(\d+(?:[.‐‑–-]\d+)*(?:[a-z]|\([a-z]\))?|[IVXLCDM]+|[A-Z])"
    r"([.:])?(?=$|\s)", re.I,
)
_BULLET = re.compile(r"^(?:[•▪●◦‣➤–—-]|\(?\d+[.)]|[A-Za-z][.)])\s+")
_LINK = re.compile(r"(?i)(\b(?:https?://|www\.)\S+|(?<![\w.+-])[\w.+-]+@[\w.-]+\.\w+)")
_BOUNDARY = re.compile(r'(?<=[.!?])\s+(?=[A-Z0-9"“‘(])')
_ABBR = re.compile(r"(?i)\b(?:e\.g|i\.e|et al|figs?|nos?|dr|prof|mr|ms|mrs|vs|[a-z])\.$")
_VIE = re.compile(r"[ĂăĐđƠơƯưẠ-ỹ]")
_ENGLISH = re.compile(
    r"\b(?:the|in|of|and|for|from|on|is|was|to|are|at|this|that|with|or|by|an|as)\b", re.I
)
_MAX_PIECES = 192


def _sentences(text: str):
    start = 0
    for boundary in _BOUNDARY.finditer(text):
        if not _ABBR.search(text, start, boundary.start()):
            yield text[start:boundary.start()]
            start = boundary.end()
    yield text[start:]


def _sentence_case(text: str) -> str:
    # Capitalized prose (common in headings) causes poor decoding with this model.
    if not text.isupper():
        return text
    text = re.sub(r"[A-Z]+", lambda m: m[0] if m[0] in _ACRONYMS else m[0].lower(), text)
    return text[:1].upper() + text[1:]


def _parts(text: str, terms=None):
    """Yield (source, fixed translation or None) in reading order."""
    for chunk in _LINK.split(text):
        if _LINK.fullmatch(chunk):
            yield chunk, chunk
            continue
        for sentence in _sentences(chunk.strip()):
            s = sentence
            if bullet := _BULLET.match(s):
                yield bullet[0], bullet[0].strip()
                s = s[bullet.end():]
            if label := _CAPTION.match(s):
                vi = _LABELS[label[1].lower()]
                if label[1].isupper():
                    vi = vi.upper()
                yield label[0], f"{vi} {label[2]}{label[3] or ''}"
                s = s[label.end():].strip()
            if not s:
                continue
            key = s.replace(" ", "") if re.fullmatch(r"(?:[A-Z] ){3,}[A-Z]", s) else s
            term = (terms or {}).get(_phrase_key(key)) or _term(key)
            if term:
                yield s, term.upper() if s.isupper() else term
            elif _MEASUREMENT.fullmatch(s):
                yield s, _localize_unit(s)
            elif (not re.search("[A-Za-z]{2}", s) or s in _ACRONYMS or _SCIENTIFIC.fullmatch(s)
                  or (_VIE.search(s) and not _ENGLISH.search(s))
                  or re.fullmatch(r"[A-Z]{1,3}[\d-]*|[\d.,±%/ ]+\s*[a-zA-Z]{1,4}(?:/[a-zA-Z]{1,3})*", s)):
                yield s, s
            else:
                yield s, None


def _month_names(source: str, vi: str) -> str:
    """Restore written months so the number guard also accepts e.g. 'April 2021'."""
    def month(m):
        i = int(m[2]) - 1
        if 0 <= i < 12 and re.search(rf"\b{_MONTHS[i]}\b", source, re.I):
            return f"{m[1]} {_MONTH_NAMES[i]}"
        return m[0]

    return re.sub(r"\b(tháng)\s+(\d{1,2})\b", month, vi, flags=re.I)


def _valid(source: str, vi: str) -> bool:
    # Reject runaway repetitions, omitted/changed numbers and unknown glyphs.
    # Compare digits in groups so a decimal point may become a decimal comma.
    return (
        bool(vi) and "⁇" not in vi and "\ufffd" not in vi
        and len(vi) <= 4 * len(source) + 20
        and not re.search(r"\b(\w{2,})(?:\s+\1){3}\b", vi, re.I)
        and re.findall(r"\d+", source) == re.findall(r"\d+", vi)
        and re.findall(r"(?<!\w)[−-](\d+)", source) == re.findall(r"(?<!\w)[−-](\d+)", vi)
        and source.count("%") == vi.count("%")
        and _measurements(source) == _measurements(vi)
        and re.findall(r"[<>≤≥]=?(?=\s*\d)", source) == re.findall(r"[<>≤≥]=?(?=\s*\d)", vi)
        and not ("patent ductus" in source.lower() and "bằng sáng chế" in vi.lower())
        and not (re.search(r"\b\d+[- ]year[- ]old\b", source, re.I)
                 and re.search(r"\b(đàn ông|phụ nữ|bé trai|bé gái)\b", vi, re.I)
                 and not re.search(r"\b(man|woman|boy|girl|male|female|he|she|his|her)\b", source, re.I))
        and (not re.search(r"\bno (?:signs?|evidence) of\b", source, re.I)
             or re.search(r"\b(không|chưa|chẳng)\b", vi, re.I) is not None)
    )


class Translator:
    """One CPU model instance shared between page batches. No network access."""

    def __init__(self, model_dir: Path):
        import ctranslate2
        import sentencepiece
        model_dir = Path(model_dir)
        if not (model_dir / "model.bin").is_file():
            raise FileNotFoundError("Thiếu mô hình dịch. Hãy khôi phục thư mục models.")
        self.sp = sentencepiece.SentencePieceProcessor(
            model_proto=(model_dir / "sentencepiece.bpe.model").read_bytes()
        )
        self.engine = ctranslate2.Translator(
            str(model_dir), device="cpu", compute_type="int8",
            inter_threads=1, intra_threads=min(4, os.cpu_count() or 1),
        )

    def _bounded(self, text: str):
        # Split near the middle on a word boundary, including long OCR runs that
        # have no punctuation. Never let CTranslate2 silently truncate the tail.
        if len(self.sp.encode(text)) <= _MAX_PIECES:
            yield text, None
            return
        spaces = [m.start() for m in re.finditer(" ", text)]
        if not spaces:
            yield text, text
            return
        pos = min(spaces, key=lambda i: abs(i - len(text) // 2))
        yield from self._bounded(text[:pos])
        yield from self._bounded(text[pos + 1:])

    def _batch(self, sources: list[str], beam: int, cardiac=False, glossary=None) -> dict[str, str]:
        if not sources:
            return {}
        prepared = [_protect(_sentence_case(s), cardiac, glossary) for s in sources]
        encoded = [self.sp.encode(t, out_type=str) + ["</s>", "en_XX"] for t, _ in prepared]
        results = self.engine.translate_batch(
            encoded, target_prefix=[["vi_VN"]] * len(encoded),
            max_batch_size=24, beam_size=beam, max_input_length=0,
            max_decoding_length=512, return_end_token=True,
        )
        output = {}
        for s, result, (_, codes) in zip(sources, results, prepared, strict=True):
            tokens = result.hypotheses[0]
            if not tokens or tokens[-1] != "</s>":
                continue
            vi = _month_names(s, self.sp.decode(tokens[:-1]).strip())
            if codes:
                if Counter(_CODE.findall(vi)) != Counter(codes.keys()):
                    continue
                vi = _CODE.sub(lambda m: codes[m[0]], vi)
                if s[:1].isupper():
                    vi = vi[:1].upper() + vi[1:]
                vi = _clinical_style(s, vi)
            if _valid(s, vi):
                vi = re.sub(r"\s+([,.:;?!])", r"\1", vi)
                if s[-1] in ".?!" and vi[-1] not in ".?!":
                    vi += s[-1]
                output[s] = vi.upper() if s.isupper() else vi
        return output

    def translate(self, texts: list[str], terms=None) -> list[str]:
        plans = []
        pending = {}
        # Resolve comparative brightness with nearby context, excluding weight comparisons.
        page = "\n".join(texts)
        cardiac = bool(re.search(r"\b(cardiac|ventricular|atrium|pulmonary|aorta|aortic|heart|stroke volume|ductus arteriosus)\b", page, re.I))
        ductus = cardiac and re.search(r"\b(?:ductus arteriosus|PDA)\b", page, re.I)
        glossary = None
        if terms:
            terms = {_phrase_key(k): v for k, v in terms.items() if _phrase_key(k)}
            glossary = _phrases({**_GENERAL_PROSE, **(_CARDIAC_TERMS if cardiac else {}), **terms})
        color_context = (
            re.search(r"\b(contrast|brightness|luminance|shade|hue)\b", page, re.I)
            and re.search(r"\b(colou?rs?|gr[ea]y|darker|black|white)\b", page, re.I)
            and not re.search(r"\b(weight|mass|weighs?|heavier|kg|pounds?)\b", page, re.I)
        )
        def model_input(text):
            if ductus:
                text = re.sub(r"\bductus\b(?!\s+(?:arteriosus|venosus|deferens))", "ductus arteriosus", text, flags=re.I)
            if cardiac:
                text = re.sub(r"\bnear or at term\b", "near or at full term", text)
                text = re.sub(r"\bhandles (?=\d+%)", "accounts for ", text)
                text = re.sub(r"\bcollapsed lungs\b", "lung collapse", text)
                text = re.sub(r"\bfall(?= in (?:the )?(?:PVR|SVR|pressure|PA))", "decrease", text, flags=re.I)
                text = re.sub(r"\bThis fall\b", "This decrease", text)
                text = re.sub(r"\bPVR falls\b", "PVR decreases", text)
            if color_context:
                text = re.sub(r"\b(is|are|appear[s]?|look[s]?) lighter\b",
                              lambda m: m[1] + (" BRIGHTER" if m[0].isupper() else " brighter"),
                              text, flags=re.I)
                if text.isupper():
                    text = re.sub(r"^COLO(U?)R IN ", r"COLO\1RS IN ", text)
            text = re.sub(r"(?i)\b(an?) (\d+)-year-old (?=who\b)",
                          lambda m: ("A" if m[1][0].isupper() else "a") + " person aged " + m[2] + " ", text)
            text = re.sub(r"(?i)\bwater drops (?=in the air|on (?:the|a) |act as|can act)",
                          lambda m: "Droplets of water " if m[0][0].isupper() else "droplets of water ", text)
            return text

        for block in texts:
            plan = []
            text = " ".join(unicodedata.normalize("NFC", block).split())
            for s, fixed in _parts(text, terms):
                if fixed is not None:
                    plan.append((s, fixed))
                else:
                    for segment, literal in self._bounded(s):
                        plan.append((segment, literal))
                        if literal is None:
                            pending[segment] = None
            plans.append(plan)
        # Guards, labels and any fallback always use the actual source, not the paraphrase.
        def decode(keys, beam):
            prompts = {s: model_input(s) for s in keys}
            output = self._batch(list(dict.fromkeys(prompts.values())), beam=beam, cardiac=cardiac, glossary=glossary)
            return {s: output[p] for s, p in prompts.items() if p in output and _valid(s, output[p])}

        translated = decode(list(pending), beam=1)
        # A rejected output gets another search before falling back to its source.
        failed = [s for s in pending if s not in translated]
        translated.update(decode(failed, beam=3))
        # A missed placeholder should not strand a whole paragraph. Retry
        # smaller clauses, then try preserving individual symbols literally.
        for s in failed:
            if s in translated or not (_SCIENTIFIC.search(s) or cardiac or terms or _GENERAL_PHRASES[0].search(s)):
                continue
            chunks = re.split(r"(?<=[,;:])\s+|(?<=[)])\s+(?=and |or |but |which )", s)
            if len(chunks) > 1:
                partial = decode(chunks, beam=2)
                candidate = " ".join(partial.get(c, c) for c in chunks)
                if len(partial) == len(set(chunks)) and _valid(s, candidate):
                    translated[s] = candidate
                    continue
            labels, codes = _protect(model_input(s), cardiac, glossary)
            if not codes:
                continue
            segments = re.split(r"(\bZX[A-Z]+\b)", labels)
            fragments = [f.strip() for f in segments if re.search(r"[a-zA-Z]{2}", f) and f not in codes]
            if not fragments:
                continue
            decoded = self._batch(list(dict.fromkeys(fragments)), beam=2)
            def piece(fragment):
                if fragment in codes:
                    return codes[fragment]
                key = fragment.strip()
                result = decoded.get(key, key)
                if key[:1].islower() and result[:1].isupper() and not result.isupper():
                    result = result[:1].lower() + result[1:]
                return fragment.replace(key, result) if key else fragment
            candidate = "".join(piece(f) for f in segments)
            if _valid(s, candidate):
                translated[s] = candidate
        return [" ".join(fixed if fixed is not None else translated.get(s, s)
                         for s, fixed in plan) for plan in plans]
