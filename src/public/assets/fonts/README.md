# Fonts

This directory owns the bundled application UI and canvas typefaces and their
notices: IBM Plex Sans for Latin interface text, Saira for authored canvas and
game-preview Latin text, and a Source Han Sans CN face for CJK, kana, and
full-width punctuation. All are SIL Open Font License 1.1; the license texts
and the product notice stay beside the font files. `tokens.less` declares the
IBM Plex and Saira faces, the generated `src/design/styles/uiFontFaces.less`
references Source Han Sans, and Vite copies `src/public/assets/fonts/` to
`assets/fonts/` in the packaged frontend.

| File                        | Purpose                                                     |
| --------------------------- | ----------------------------------------------------------- |
| `IBMPlexSans-400.woff2`     | Latin interface face, regular weight.                       |
| `IBMPlexSans-500.woff2`     | Latin interface face, medium weight.                        |
| `IBMPlexSans-600.woff2`     | Latin interface face, semibold weight.                      |
| `Saira-Regular.ttf`         | Authored canvas and game-preview Latin face.                |
| `SourceHanSansCN-UI.woff2`  | CJK interface and canvas subset; warmed before shell mount. |
| `ui/*.woff2`                | Exact-range CJK slices targeting 200 KiB each; loaded only for entered characters. |
| `LICENSE-Saira.txt`         | Saira license text.                                         |
| `LICENSE-IBMPlexSans.txt`   | IBM Plex Sans license text.                                 |
| `LICENSE-SourceHanSans.txt` | Source Han Sans license text.                               |
| `NOTICE.txt`                | Required product notice for the bundle.                     |

The full Source Han Sans CN OTF is a regeneration source, not a shipped asset.
It lives at `scripts/fonts/SourceHanSansCN-Regular.otf` so the web build never
downloads its 8 MiB of unused glyphs. Regenerate the UI subset, the on-demand
slices, and their `@font-face` sheet with:

```powershell
npm run build:font
```

The command requires Python 3 with `fontTools` and `brotli`. It reads the
interface, theme, Extension, and skin text under `src/`, so rerun it whenever
user-visible text changes. The UI face loads first; a user-authored character
outside the UI subset makes the browser request only its exact unicode-range
slice. The generator starts with stable Unicode buckets, measures the
compressed WOFF2 output, and splits an oversized bucket until it fits the 200
KiB transfer target. `npm run check:font` rejects overlapping ranges, orphaned
files, and slices over that budget.
The system CJK face is only the loading or missing-glyph fallback. Keep the
filenames and license files with any replacement, and update the font
declarations, the licenses, and `NOTICE.txt` in the same edit.
