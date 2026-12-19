"""PDF admission through the Desktop validator, with bounded text probing."""
import hashlib
import unicodedata
from dataclasses import dataclass
from pathlib import Path

import pymupdf

from songngu.pdf import pages


class PdfValidationError(ValueError):
    def __init__(self, status_code: int, code: str, message: str):
        super().__init__(message)
        self.status_code, self.code, self.message = status_code, code, message


@dataclass(frozen=True)
class ValidatedPdf:
    page_count: int
    file_size: int
    content_hash: str
    has_text_layer: bool
    toc: list


def normalize_filename(filename: str) -> str:
    return ''.join(c for c in unicodedata.normalize('NFC', filename)
                   if c not in '/\\' and not unicodedata.category(c).startswith('C')).strip()[:240] or 'document.pdf'


def validate_staged_pdf(staged_path: Path, filename: str, max_bytes: int = 25 * 1024 * 1024,
                        max_pages: int = 200, content_type: str | None = None) -> ValidatedPdf:
    size = staged_path.stat().st_size
    if size == 0:
        raise PdfValidationError(400, 'EMPTY_FILE', 'Tệp tải lên đang trống.')
    if size > max_bytes:
        raise PdfValidationError(413, 'FILE_TOO_LARGE', 'Tài liệu vượt quá dung lượng cho phép.')
    with staged_path.open('rb') as stream:
        magic = b'%PDF-' in stream.read(1024)
    if not magic:
        # Clearly different formats are unsupported even when renamed to .pdf.
        with staged_path.open('rb') as stream:
            prefix = stream.read(1024)
        corrupted = filename.lower().endswith('.pdf') and (prefix.startswith(b'%PDF') or b'obj' in prefix or b'xref' in prefix)
        code = 'CORRUPTED_PDF' if corrupted else 'UNSUPPORTED_FILE_TYPE'
        raise PdfValidationError(422 if corrupted else 415, code,
                                 'Tệp PDF bị hỏng hoặc chưa được tải đầy đủ.' if corrupted else 'Chỉ hỗ trợ tài liệu PDF.')
    try:
        info = pages.inspect(staged_path)
        count = int(info['pages'])
        if count < 1:
            raise PdfValidationError(422, 'INVALID_PDF', 'Tệp này không phải là PDF hợp lệ.')
        if count > max_pages:
            raise PdfValidationError(422, 'PAGE_LIMIT_EXCEEDED', 'Tài liệu vượt quá số trang cho phép.')
        with pymupdf.open(staged_path, filetype='pdf') as doc:
            if doc.needs_pass:
                raise PdfValidationError(422, 'PASSWORD_PROTECTED_PDF', 'Tài liệu đang được bảo vệ bằng mật khẩu.')
            has_text = any(doc[i].get_text().strip() for i in range(min(3, count)))
    except PdfValidationError:
        raise
    except (ValueError, RuntimeError) as exc:
        message = str(exc).lower()
        if 'mật khẩu' in message or 'password' in message:
            raise PdfValidationError(422, 'PASSWORD_PROTECTED_PDF', 'Tài liệu đang được bảo vệ bằng mật khẩu.') from None
        if 'không tìm thấy trang' in message:
            raise PdfValidationError(422, 'INVALID_PDF', 'Tệp này không phải là PDF hợp lệ.') from None
        raise PdfValidationError(422, 'CORRUPTED_PDF', 'Tệp PDF bị hỏng hoặc chưa được tải đầy đủ.') from None
    with staged_path.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    return ValidatedPdf(count, size, digest, bool(has_text), info.get('toc', []))
