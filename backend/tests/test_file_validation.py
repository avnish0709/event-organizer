from io import BytesIO
import warnings

import pytest
from PIL import Image
from pypdf import PdfWriter

from app.services.file_validation import UploadFileValidationError, validate_upload


def image_bytes(format_name: str, **options) -> bytes:
    output = BytesIO()
    Image.new("RGB", (8, 6), color=(35, 80, 140)).save(output, format=format_name, **options)
    return output.getvalue()


def test_valid_jpeg_and_progressive_jpeg_decode_by_content():
    jpeg_with_trailing_metadata = image_bytes("JPEG") + b"camera-sidecar-metadata"
    regular = validate_upload("front.jpeg", "image/jpeg", jpeg_with_trailing_metadata, purpose="photograph", max_bytes=1024 * 1024)
    progressive = validate_upload("progressive.jpg", "image/jpeg", image_bytes("JPEG", progressive=True), purpose="photograph", max_bytes=1024 * 1024)

    assert regular.filename == "front.jpg"
    assert regular.content_type == "image/jpeg"
    assert progressive.extension == ".jpg"
    assert progressive.content_type == "image/jpeg"


def test_valid_png_and_webp_are_supported_for_photographs():
    png = validate_upload("plan.png", "image/png", image_bytes("PNG"), purpose="photograph", max_bytes=1024 * 1024)
    webp = validate_upload("venue.webp", "image/webp", image_bytes("WEBP"), purpose="photograph", max_bytes=1024 * 1024)

    assert png.filename == "plan.png" and png.content_type == "image/png"
    assert webp.filename == "venue.webp" and webp.content_type == "image/webp"


def test_supported_image_with_mismatched_extension_and_mime_is_normalized_from_decoded_format():
    jpeg = validate_upload("venue.webp", "image/webp", image_bytes("JPEG"), purpose="photograph", max_bytes=1024 * 1024)
    webp = validate_upload("venue.jpeg", "image/jpeg", image_bytes("WEBP"), purpose="photograph", max_bytes=1024 * 1024)

    assert (jpeg.filename, jpeg.extension, jpeg.content_type) == ("venue.jpg", ".jpg", "image/jpeg")
    assert (webp.filename, webp.extension, webp.content_type) == ("venue.webp", ".webp", "image/webp")


def test_corrupt_images_and_unsupported_image_formats_are_rejected_with_actionable_errors():
    with pytest.raises(UploadFileValidationError, match="corrupted or unreadable"):
        validate_upload("bad.jpg", "image/jpeg", image_bytes("JPEG")[:24], purpose="photograph", max_bytes=1024 * 1024)
    with pytest.raises(UploadFileValidationError, match="Detected GIF image.*JPEG, PNG, or WebP"):
        validate_upload("animation.gif", "image/gif", image_bytes("GIF"), purpose="photograph", max_bytes=1024 * 1024)


def test_executable_payload_is_not_accepted_as_an_image():
    with pytest.raises(UploadFileValidationError, match="corrupted or unreadable"):
        validate_upload("program.exe", "application/x-msdownload", b"MZ\x90\x00fake executable payload", purpose="photograph", max_bytes=1024 * 1024)


def test_blueprints_accept_pdf_jpeg_and_png_but_not_webp():
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    pdf = BytesIO()
    writer.write(pdf)

    validated_pdf = validate_upload("drawing.txt", "text/plain", pdf.getvalue(), purpose="blueprint", max_bytes=1024 * 1024)
    validated_jpeg = validate_upload("drawing.png", "image/png", image_bytes("JPEG"), purpose="blueprint", max_bytes=1024 * 1024)
    validated_png = validate_upload("drawing.png", "image/png", image_bytes("PNG"), purpose="blueprint", max_bytes=1024 * 1024)
    assert validated_pdf.filename == "drawing.pdf" and validated_pdf.content_type == "application/pdf"
    assert validated_jpeg.filename == "drawing.jpg" and validated_jpeg.content_type == "image/jpeg"
    assert validated_png.filename == "drawing.png" and validated_png.content_type == "image/png"
    with pytest.raises(UploadFileValidationError, match="WebP is supported for reference photographs only"):
        validate_upload("drawing.webp", "image/webp", image_bytes("WEBP"), purpose="blueprint", max_bytes=1024 * 1024)


def test_pdf_with_javascript_is_rejected():
    writer = PdfWriter()
    writer.add_blank_page(width=72, height=72)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", DeprecationWarning)
        writer.add_js("app.alert('unsafe')")
    pdf = BytesIO()
    writer.write(pdf)

    with pytest.raises(UploadFileValidationError, match="active or embedded content"):
        validate_upload("unsafe.pdf", "application/pdf", pdf.getvalue(), purpose="blueprint", max_bytes=1024 * 1024)
