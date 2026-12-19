"""Content-based validation and safe normalization for uploaded venue files."""

from __future__ import annotations

import warnings
from dataclasses import dataclass
from io import BytesIO
from pathlib import PurePosixPath

from PIL import Image, UnidentifiedImageError
from pypdf import PdfReader

MAX_IMAGE_PIXELS = 40_000_000
IMAGE_TYPES = {
    "JPEG": (".jpg", "image/jpeg"),
    "PNG": (".png", "image/png"),
    "WEBP": (".webp", "image/webp"),
}
ACTIVE_PDF_KEYS = {
    "/JavaScript",
    "/JS",
    "/Launch",
    "/EmbeddedFiles",
    "/EmbeddedFile",
    "/RichMedia",
    "/XFA",
}
ACTIVE_PDF_ACTIONS = {
    "/JavaScript",
    "/Launch",
    "/SubmitForm",
    "/ImportData",
    "/Rendition",
    "/RichMediaExecute",
}


class UploadFileValidationError(ValueError):
    def __init__(self, detail: str, status_code: int = 415):
        super().__init__(detail)
        self.status_code = status_code


@dataclass(frozen=True)
class ValidatedUpload:
    filename: str
    extension: str
    content_type: str
    data: bytes


def _safe_filename(filename: str | None) -> str:
    if not filename or len(filename) > 255 or "/" in filename or "\\" in filename:
        raise UploadFileValidationError("Filename must be a plain file name without directory paths.", 400)
    if any(ord(character) < 32 for character in filename):
        raise UploadFileValidationError("Filename contains unsupported control characters.", 400)
    return filename


def _pdf_has_active_content(value: object, seen: set[int] | None = None) -> str | None:
    """Walk parsed PDF objects so compressed JavaScript/actions are also detected."""
    from pypdf.generic import ArrayObject, DictionaryObject

    visited = seen if seen is not None else set()
    if hasattr(value, "get_object"):
        try:
            value = value.get_object()
        except Exception:
            return "unreadable PDF object"
    identity = id(value)
    if identity in visited:
        return None
    visited.add(identity)

    if isinstance(value, DictionaryObject):
        for key, item in value.items():
            key_name = str(key)
            item_name = str(item)
            if key_name in ACTIVE_PDF_KEYS:
                return key_name
            if key_name == "/S" and item_name in ACTIVE_PDF_ACTIONS:
                return item_name
            found = _pdf_has_active_content(item, visited)
            if found:
                return found
    elif isinstance(value, ArrayObject):
        for item in value:
            found = _pdf_has_active_content(item, visited)
            if found:
                return found
    return None


def _validate_pdf(data: bytes) -> None:
    if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-1024:]:
        raise UploadFileValidationError("This file does not contain a complete PDF. Re-export the blueprint and try again.")
    try:
        reader = PdfReader(BytesIO(data), strict=True)
        if reader.is_encrypted:
            raise UploadFileValidationError("Password-protected PDF blueprints are not supported. Save an unencrypted copy.")
        if len(reader.pages) == 0:
            raise UploadFileValidationError("The PDF has no readable pages. Export the blueprint again.")
        active_key = _pdf_has_active_content(reader.trailer)
        if active_key:
            raise UploadFileValidationError(
                f"This PDF contains active or embedded content ({active_key}). Remove scripts or attachments and export a clean blueprint."
            )
    except UploadFileValidationError:
        raise
    except Exception as error:
        raise UploadFileValidationError("The PDF is damaged or unreadable. Re-export the blueprint and try again.") from error


def _decode_image(data: bytes) -> str:
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(BytesIO(data)) as image:
                detected_format = (image.format or "").upper()
                if detected_format not in IMAGE_TYPES:
                    raise UploadFileValidationError(
                        f"Detected {detected_format or 'an unsupported'} image format. Use JPEG, PNG, or WebP."
                    )
                if image.width * image.height > MAX_IMAGE_PIXELS:
                    raise UploadFileValidationError("Image dimensions exceed the 40-megapixel upload limit.", 413)
                image.verify()
            # verify() checks container integrity but does not decode all pixel data.
            # Reopen and load to catch truncated/corrupt JPEG scans and image payloads.
            with Image.open(BytesIO(data)) as image:
                if (image.format or "").upper() != detected_format:
                    raise UploadFileValidationError("Image format changed while decoding. Choose another file.")
                image.load()
        return detected_format
    except UploadFileValidationError:
        raise
    except Image.DecompressionBombError as error:
        raise UploadFileValidationError("Image dimensions exceed the safe processing limit.", 413) from error
    except (Image.DecompressionBombWarning, UnidentifiedImageError, OSError, SyntaxError, ValueError) as error:
        raise UploadFileValidationError(
            "The image is corrupted or unreadable. Re-export it as JPEG, PNG, or WebP and try again."
        ) from error


def validate_upload(
    filename: str | None,
    declared_content_type: str | None,
    data: bytes,
    *,
    purpose: str,
    max_bytes: int,
) -> ValidatedUpload:
    safe_name = _safe_filename(filename)
    if not data:
        raise UploadFileValidationError("The selected file is empty.", 400)
    if len(data) > max_bytes:
        raise UploadFileValidationError(f"Files must be no larger than {max_bytes} bytes.", 413)

    if data.startswith(b"%PDF-"):
        if purpose != "blueprint":
            raise UploadFileValidationError("Reference photographs must be JPEG, PNG, or WebP. PDF files are supported for blueprints only.")
        _validate_pdf(data)
        extension, content_type = ".pdf", "application/pdf"
    else:
        detected_format = _decode_image(data)
        extension, content_type = IMAGE_TYPES[detected_format]
        if purpose == "blueprint" and detected_format == "WEBP":
            raise UploadFileValidationError("Blueprint images must be PDF, JPEG, or PNG. WebP is supported for reference photographs only.")

    stem = PurePosixPath(safe_name).stem.strip(" .")
    normalized_filename = f"{stem or 'venue-upload'}{extension}"
    # The browser MIME type and file suffix are advisory only. Detection and decoding above
    # are authoritative, so misleading but decodable image filenames are safely normalized.
    _ = declared_content_type
    return ValidatedUpload(normalized_filename, extension, content_type, data)
