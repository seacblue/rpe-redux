"""
Build the shipped CJK interface font and its on-demand CJK slices.

The UI subset is the first @font-face and is loaded by the editor shell. The
remaining glyphs are split into unicode-range slices; the browser requests only
the slice that contains a character a user actually enters, so arbitrary chart
text keeps the designed face without shipping the full 8 MiB face up front.

`scripts/buildUiFont.mjs` supplies the collected UI text. Requires fontTools
and brotli, the same dependencies as `python -m fontTools.subset`.
"""

import argparse
import shutil
from collections import deque
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

FACE_FAMILY = "Source Han Sans CN"
# Stable buckets keep adjacent codepoints together; oversized buckets split
# recursively after the compressed WOFF2 size is measured.
CHUNK_CODEPOINTS = 640
CHUNK_TARGET_BYTES = 200 * 1024


def subsetter_options() -> subset.Options:
    """Options matching the documented web subset flags."""
    options = subset.Options()
    options.flavor = "woff2"
    options.name_IDs = ["*"]
    options.name_legacy = True
    options.name_languages = ["*"]
    options.glyph_names = True
    options.symbol_cmap = True
    options.legacy_cmap = True
    options.notdef_glyph = True
    options.notdef_outline = True
    options.recommended_glyphs = True
    options.recalc_timestamp = False
    return options


def write_subset(full_font: Path, codepoints: set[int], output: Path) -> int:
    """Write one WOFF2 subset using the web subset flags."""
    font = TTFont(full_font)
    subsetter = subset.Subsetter(options=subsetter_options())
    subsetter.populate(unicodes=codepoints)
    subsetter.subset(font)
    font.flavor = "woff2"
    font.recalcTimestamp = False
    font.save(output)
    return output.stat().st_size


def coalesce(codepoints: set[int]) -> list[tuple[int, int]]:
    """Turn a set of codepoints into inclusive ranges for unicode-range."""
    ranges: list[tuple[int, int]] = []
    for codepoint in sorted(codepoints):
        if ranges and codepoint == ranges[-1][1] + 1:
            ranges[-1] = (ranges[-1][0], codepoint)
        else:
            ranges.append((codepoint, codepoint))
    return ranges


def unicode_range(ranges: list[tuple[int, int]]) -> str:
    """Format ranges as the CSS unicode-range descriptor."""
    parts = []
    for start, end in ranges:
        parts.append(f"U+{start:X}" if start == end else f"U+{start:X}-{end:X}")
    return ", ".join(parts)


def face(url: str, ranges: list[tuple[int, int]]) -> str:
    """One @font-face for a shipped slice."""
    return "\n".join(
        [
            "@font-face {",
            f'  font-family: "{FACE_FAMILY}";',
            f'  src: url("{url}") format("woff2");',
            "  font-weight: 400;",
            "  font-style: normal;",
            "  font-display: swap;",
            f"  unicode-range: {unicode_range(ranges)};",
            "}",
        ]
    )


def block_chunks(codepoints: set[int]) -> list[list[int]]:
    """Group codepoints into stable Unicode blocks before size splitting."""
    blocks: dict[int, list[int]] = {}
    for codepoint in sorted(codepoints):
        blocks.setdefault(codepoint // CHUNK_CODEPOINTS, []).append(codepoint)
    return list(blocks.values())


def write_sized_chunks(
    full_font: Path, codepoints: set[int], chunks_dir: Path
) -> list[tuple[list[int], int]]:
    """Write Unicode blocks once and split only the files that exceed the target."""
    chunks: list[tuple[list[int], int]] = []
    pending = deque(block_chunks(codepoints))
    while pending:
        chunk = pending.popleft()
        start, end = chunk[0], chunk[-1]
        name = f"SourceHanSansCN-{start:04X}-{end:04X}.woff2"
        output = chunks_dir / name
        size = write_subset(full_font, set(chunk), output)
        if size <= CHUNK_TARGET_BYTES or len(chunk) == 1:
            if size > CHUNK_TARGET_BYTES:
                raise RuntimeError(
                    f"Single glyph U+{chunk[0]:X} exceeds the {CHUNK_TARGET_BYTES} byte slice budget"
                )
            chunks.append((chunk, size))
            continue
        output.unlink()
        middle = len(chunk) // 2
        pending.appendleft(chunk[middle:])
        pending.appendleft(chunk[:middle])
    return chunks


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--full", required=True, type=Path)
    parser.add_argument("--text", required=True, type=Path)
    parser.add_argument("--out-dir", required=True, type=Path)
    parser.add_argument("--css", required=True, type=Path)
    args = parser.parse_args()

    text = args.text.read_text(encoding="utf-8")
    ui_codepoints = {ord(character) for character in text}
    cmap = TTFont(args.full).getBestCmap()
    font_codepoints = set(cmap)
    ui_codepoints &= font_codepoints

    args.out_dir.mkdir(parents=True, exist_ok=True)
    chunks_dir = args.out_dir / "ui"
    if chunks_dir.exists():
        shutil.rmtree(chunks_dir)
    chunks_dir.mkdir(parents=True, exist_ok=True)

    ui_output = args.out_dir / "SourceHanSansCN-UI.woff2"
    write_subset(args.full, ui_codepoints, ui_output)
    faces = [face("/assets/fonts/SourceHanSansCN-UI.woff2", coalesce(ui_codepoints))]

    remaining = font_codepoints - ui_codepoints
    sized = write_sized_chunks(args.full, remaining, chunks_dir)
    chunk_sizes = [size for _, size in sized]
    for chunk, _size in sized:
        start, end = chunk[0], chunk[-1]
        name = f"SourceHanSansCN-{start:04X}-{end:04X}.woff2"
        faces.append(face(f"/assets/fonts/ui/{name}", coalesce(set(chunk))))

    header = [
        "// Generated by scripts/buildUiFont.py. Do not edit by hand.",
        "// Run `npm run build:font` after changing interface or theme text.",
        "// The UI face ships first; each CJK slice loads only when its",
        "// unicode-range is needed by a rendered character.",
        "",
    ]
    args.css.write_text("\n".join(header) + "\n\n".join(faces) + "\n", encoding="utf-8")

    ui_size = ui_output.stat().st_size
    chunk_size = sum(chunk_sizes)
    oversized = [size for size in chunk_sizes if size > CHUNK_TARGET_BYTES]
    print(
        f"Font slices: UI {ui_size / 1048576:.2f} MiB + "
        f"{len(sized)} CJK chunks {chunk_size / 1048576:.2f} MiB "
        f"(target {CHUNK_TARGET_BYTES / 1024:.0f} KiB, "
        f"max {max(chunk_sizes, default=0) / 1024:.1f} KiB)."
    )
    if oversized:
        print(f"Warning: {len(oversized)} chunks exceed the target size.")


if __name__ == "__main__":
    main()
