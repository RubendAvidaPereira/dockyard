import io
import os
import struct
from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC_PATH = os.path.join(ROOT, "assets", "branding", "icon-source.jpg")
TAURI_ICONS_DIR = os.path.join(ROOT, "src-tauri", "icons")
OUT_ICO = os.path.join(TAURI_ICONS_DIR, "icon.ico")
OUT_ICON_32 = os.path.join(TAURI_ICONS_DIR, "32x32.png")
OUT_ICON_128 = os.path.join(TAURI_ICONS_DIR, "128x128.png")
OUT_ICON_256 = os.path.join(TAURI_ICONS_DIR, "128x128@2x.png")
OUT_ICON_512 = os.path.join(TAURI_ICONS_DIR, "icon.png")
OUT_RENDERER_PNG = os.path.join(ROOT, "src", "assets", "dockyard-icon.png")


def build_master_icon() -> Image.Image:
    src = Image.open(SRC_PATH).convert("RGBA")
    w, h = src.size
    if w != h:
        side = min(w, h)
        left = (w - side) // 2
        top = (h - side) // 2
        src = src.crop((left, top, left + side, top + side))

    base = src.resize((1024, 1024), Image.Resampling.LANCZOS)

    # 4x supersampled squircle / rounded-square mask
    scale = 4
    hi_size = 1024 * scale
    pad = 36 * scale
    radius = 210 * scale

    mask_hi = Image.new("L", (hi_size, hi_size), 0)
    mask_draw = ImageDraw.Draw(mask_hi)
    mask_draw.rounded_rectangle(
        [pad, pad, hi_size - pad, hi_size - pad],
        radius=radius,
        fill=255,
    )
    mask = mask_hi.resize((1024, 1024), Image.Resampling.LANCZOS)

    # Subtle inner rim highlight for crisp separation on dark/light backgrounds
    rim_hi = Image.new("RGBA", (hi_size, hi_size), (0, 0, 0, 0))
    rim_draw = ImageDraw.Draw(rim_hi)
    rim_width = 3 * scale
    rim_draw.rounded_rectangle(
        [pad + rim_width // 2, pad + rim_width // 2, hi_size - pad - rim_width // 2, hi_size - pad - rim_width // 2],
        radius=radius - rim_width // 2,
        outline=(58, 82, 117, 166),
        width=rim_width,
    )
    rim = rim_hi.resize((1024, 1024), Image.Resampling.LANCZOS)

    canvas = Image.new("RGBA", (1024, 1024), (0, 0, 0, 0))
    canvas.paste(base, (0, 0), mask)
    canvas = Image.alpha_composite(canvas, rim)
    return canvas


def encode_bmp_dib(img: Image.Image) -> bytes:
    size = img.width
    header_size = 40
    pixel_bytes = size * size * 4
    and_stride = ((size + 31) // 32) * 4
    and_bytes = and_stride * size

    buf = bytearray(header_size + pixel_bytes + and_bytes)
    struct.pack_into(
        "<IiiHHIIiiII",
        buf,
        0,
        header_size,
        size,
        size * 2,  # XOR + AND mask height
        1,         # planes
        32,        # 32-bit BGRA
        0,         # BI_RGB
        pixel_bytes,
        0,
        0,
        0,
        0,
    )

    pixels = img.tobytes("raw", "BGRA")
    row_bytes = size * 4
    for y in range(size):
        src_y = size - 1 - y
        src_start = src_y * row_bytes
        dst_start = header_size + y * row_bytes
        buf[dst_start : dst_start + row_bytes] = pixels[src_start : src_start + row_bytes]

    # Bottom-up 1-bit AND mask (1 = transparent where alpha < 128)
    mask_offset = header_size + pixel_bytes
    for y in range(size):
        src_y = size - 1 - y
        row_base = mask_offset + y * and_stride
        src_row = src_y * row_bytes
        for x in range(size):
            alpha = pixels[src_row + x * 4 + 3]
            if alpha < 128:
                buf[row_base + (x >> 3)] |= 0x80 >> (x & 7)

    return bytes(buf)


def encode_png_bytes(img: Image.Image) -> bytes:
    bio = io.BytesIO()
    img.save(bio, format="PNG", optimize=True)
    return bio.getvalue()


def write_ico(master: Image.Image, path: str) -> None:
    sizes = [16, 24, 32, 48, 64, 128, 256]
    frames: list[tuple[int, bytes]] = []
    for size in sizes:
        resized = master.resize((size, size), Image.Resampling.LANCZOS)
        data = encode_png_bytes(resized) if size == 256 else encode_bmp_dib(resized)
        frames.append((size, data))

    header = struct.pack("<HHH", 0, 1, len(frames))
    offset = 6 + len(frames) * 16
    entries = []
    for size, data in frames:
        w = 0 if size >= 256 else size
        h = 0 if size >= 256 else size
        entries.append(struct.pack("<BBBBHHII", w, h, 0, 0, 1, 32, len(data), offset))
        offset += len(data)

    with open(path, "wb") as f:
        f.write(header)
        for entry in entries:
            f.write(entry)
        for _, data in frames:
            f.write(data)


def main() -> None:
    master = build_master_icon()

    os.makedirs(TAURI_ICONS_DIR, exist_ok=True)
    master.resize((32, 32), Image.Resampling.LANCZOS).save(OUT_ICON_32, format="PNG", optimize=True)
    master.resize((128, 128), Image.Resampling.LANCZOS).save(OUT_ICON_128, format="PNG", optimize=True)
    master.resize((256, 256), Image.Resampling.LANCZOS).save(OUT_ICON_256, format="PNG", optimize=True)
    master.resize((512, 512), Image.Resampling.LANCZOS).save(OUT_ICON_512, format="PNG", optimize=True)

    os.makedirs(os.path.dirname(OUT_RENDERER_PNG), exist_ok=True)
    master.resize((128, 128), Image.Resampling.LANCZOS).save(OUT_RENDERER_PNG, format="PNG", optimize=True)

    write_ico(master, OUT_ICO)
    print(f"Generated {OUT_ICO}, {OUT_ICON_32}, {OUT_ICON_128}, {OUT_ICON_256}, {OUT_ICON_512}, and {OUT_RENDERER_PNG}")


if __name__ == "__main__":
    main()
