# Vaulto Note — Google Play store graphics

Marketing banners for the Google Play listing. Every phone screen is a **real
screenshot of the shipped app** (phones: release build 1.0.87 on an Android 16 Pixel-class
emulator, 1080×2400; tablets: build 1.0.116, 2560×1600) — nothing in the screen is redrawn or mocked up. The
screenshot sits in an **Android handset** frame (412×915 dp viewport, centre
punch-hole) under a headline and subhead, with the **real app logo** (extracted
from `assets/icon.png`). Opaque background, no transparency. Never an iPhone frame.

## Languages: 29 Play listing locales

Each Play listing locale gets its own folder with the banner text in that language,
so every user sees images in their device language.

| Folder | Play locale | App UI and handwriting inside the frames |
|---|---|---|
| `en/` | en-US (default) | English |
| `ru/` | ru-RU | Russian |
| `de/` `es/` `fr/` `pt/` `ja/` `zh/` `hi/` `ar/` | de-DE, es-ES, fr-FR, pt-BR, ja-JP, zh-CN, hi-IN, ar | Tablet set: own UI and handwriting. Phone set: English captures for now (see below) |
| `es-419/` | es-419 | Spanish (uses `raw/es`) |
| `cs-CZ/` `da-DK/` `fi-FI/` `hu-HU/` `id/` `it-IT/` `iw-IL/` `ko-KR/` `nl-NL/` `no-NO/` `pl-PL/` `ro/` `sk/` `sv-SE/` `th/` `tr-TR/` `uk/` `vi/` | same code in Play | English (the app has no such UI language) |

Only `en/` and `ru/` (and `_src/raw/`) are in git; the other locale folders and
`_src/html/` are generated, run `build.py` + `render.sh` to recreate them before
uploading.

Banner copy: `_src/copy_text.py` (10 app languages) and `_src/copy_more.py` (the other
19). RTL banners (`ar`, `iw-IL`) mirror the layout. `build.py` takes each capture from
`raw/<lang>/`, then from the base language (`es-419` → `es`), then from `raw/en/`.

**Not done yet:** the phone captures (01–08, including `03_handwriting`) exist only for
`en` and `ru`. Every other locale shows the English phone screens under translated
text. To localise them, shoot `raw/<lang>/<key>.png` on the phone AVD and rebuild.

## Phone screenshot order = conversion funnel

Upload the phone screenshots **in this numbered order**. Most users only see the
first 1–3, so the sequence is: hook → differentiator → value → proof → trust → breadth.

| # | File | Real screen | EN headline | RU headline |
|---|------|-------------|-------------|-------------|
| — | `feature-graphic_1024x500.png` | Handwritten note on the phone | Voice and handwritten notes. Private AI. | Голос и рукопись. Приватный ИИ. |
| 1 | `01_voice-to-text_1080x1920.png` | Recorder bar over the notes list | Speak. It's text. | Говорите. Текст готов. |
| 2 | `02_works-offline_1080x1920.png` | Settings → on-device models, airplane mode on | Works in airplane mode. | Работает в авиарежиме. |
| 3 | `03_handwriting_1080x1920.png` | Note with a handwritten checklist and sketch | Write it. Draw it. | Пишите. Рисуйте. |
| 4 | `04_ask-your-notes_1080x1920.png` | Ask your notes, answers with sources | Ask your notes. | Спросите свои заметки. |
| 5 | `05_tasks-reminders_1080x1920.png` | Find tasks sheet | Tasks from your voice. | Задачи из голоса. |
| 6 | `06_meeting-notes_1080x1920.png` | Meeting Notes version of a transcript | Meetings, summed up. | Встречи — в итогах. |
| 7 | `07_private_1080x1920.png` | "Protect this note?" dialog | Your notes. Yours alone. | Ваши заметки. Только ваши. |
| 8 | `08_organized_1080x1920.png` | Notes list, dark theme, #tags | Everything in one place. | Всё нужное в одном месте. |

The home-screen widget banner was dropped to make room for handwriting (Play allows
at most 8 phone screenshots).

## Tablet screenshots (7- and 10-inch)

`<lang>/tablet/*.png`, 2560×1440 (16:9), real captures from a 2560×1600 Android
tablet emulator inside a tablet frame. Upload the same set to both the 7-inch and
the 10-inch tablet slots.

| # | File | Real screen | EN headline |
|---|------|-------------|-------------|
| 1 | `01_handwriting_2560x1440.png` | Drawing editor: handwritten launch plan, diagram, sketch | Your tablet, now a notebook. |
| 2 | `02_pdf-and-photos_2560x1440.png` | Lecture PDF with handwritten notes, highlights and circles | Write on PDFs and photos. |
| 3 | `03_record-while-writing_2560x1440.png` | Meeting notes drawn while recording (red timer) | Write and record at once. |
| 4 | `04_all-notes_2560x1440.png` | Notes grid: pinned drawings above text notes | Ink and voice, side by side. |
| 5 | `05_dark-theme_2560x1440.png` | Mind map in the dark theme | Sketch ideas, day or night. |

### How the handwriting was made

The ink is real: strokes are drawn into the app through `adb shell monkey` pointer
events, so the app's own pens, highlighter and colours render them. The stroke paths
come from skeletonised handwriting fonts: Caveat (Latin/Cyrillic), Klee One (ja),
Long Cang (zh), Kalam (hi) and Harmattan (ar). For Arabic the scene and the strokes are
mirrored and the app runs in its RTL layout. The lecture slide is a generated PDF in
each language, inserted with Insert → PDF to write on. The generator scripts were
session tooling and are not kept in the repo.

## How it's built

```
_src/raw/<lang>/<key>.png   real emulator captures: phone 1080x2400, tablet t*.png 2560x1600
_src/build.py               copy + frame -> _src/html/*.html
_src/render.sh              headless Chrome + ImageMagick -> <lang>/, <lang>/tablet/, icon_512x512.png
```

HTML rendered by headless Chrome, then supersampled down (banners 3×, feature 4×)
for crisp edges; flattened onto the canvas colour so output is fully opaque.

Chrome does **not** hand back a viewport of exactly `--window-size` — it comes back
taller, with the surplus painted in the html background colour. Resizing that
capture straight to W×H squashed the artwork vertically (17% on the feature
graphic) and left a flat dead band along the bottom edge. So `render.sh` renders
deliberately taller, then crops the exact top-left `W*dsf × H*dsf` design box and
downsamples that. Don't "simplify" it back to a plain `-resize W×H!`.

### Regenerate (from the existing raw captures)

```bash
cd _src
python3 build.py     # writes html/*.html
bash render.sh       # renders every ../<lang>/ (+ tablet/) and ../icon_512x512.png, exact sizes, opaque
```

`render.sh` maps each banner key to its final store filename (e.g. `01_record` →
`01_voice-to-text_1080x1920.png`) in `store_name()`, deletes the old PNGs in `en/`
and `ru/` and writes the full set again, so both languages stay in sync. It runs on
the stock macOS bash 3.2; it finds Chrome on `PATH` or in `/Applications` (override
with `CHROME=...`) and needs ImageMagick 7 (`magick`). Fonts (Inter) are bundled in
`_src/fonts/`. Reorder or reword via `BANNERS` / `FG` in `build.py`; if you add,
rename or reorder a banner key, update `store_name()` in `render.sh` to match.

### Re-shooting the raw captures

The captures were taken on the `vaulto_test` AVD (Pixel-class, 1080×2400, 420 dpi,
Android 16 google_apis), release build installed, **guest mode** (no account), the
on-device models downloaded (Whisper Base/Turbo, Qwen3.5 4B) and AI set to
**On this phone** in Settings → Advanced AI Settings. All AI output in the shots
(transcripts, Ask-your-notes answers, tasks, meeting notes) was produced live by the
on-device models.

- Demo notes are created through the real share intake:
  `adb shell am start -a android.intent.action.SEND -t text/plain -n com.vaultonotemobile/.MainActivity --es android.intent.extra.TEXT "…" --es android.intent.extra.SUBJECT "Title"`
  (set the device clock first with `adb root` + `adb shell date MMDDhhmmYYYY.ss`
  so the cards get believable dates). The voice note is a `say`-generated audio
  file shared to the app from the Files app, transcribed on the phone.
- The recorder waveform needs audio input: start the emulator with
  `-allow-host-audio` and feed it through a loopback device (e.g. BlackHole).
- `bash _src/capture.sh <en|ru> <key>` sets 12:00 / full battery / Wi-Fi demo mode
  and saves `raw/<lang>/<key>.png`. For `02_offline` use `capture.sh <lang>
  02_offline airplane` with airplane mode really on: SystemUI on this image does not
  draw the airplane icon in demo mode, so that shot uses the real status bar. The
  emulator's own "serial console" notification icon (a debug artefact that does not
  exist on real phones) was painted out next to the clock in those two captures;
  nothing else in any capture is edited.
- The language is switched in Settings → App Language; the dark-theme shot (07) uses
  Settings → Theme → Dark.
