#!/usr/bin/env bash
# Renders html/*.html -> the final store PNGs in ../en and ../ru, opaque and at
# exact sizes. Run `python3 build.py` first to (re)generate html/.
# Works with the stock macOS bash 3.2 (no associative arrays).
set -e
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"

# Chrome: $CHROME, else google-chrome / chromium on PATH, else the macOS app bundle.
if [ -z "$CHROME" ]; then
  for c in google-chrome google-chrome-stable chromium chromium-browser \
           "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
    if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then CHROME="$c"; break; fi
  done
fi
[ -n "$CHROME" ] || { echo "Chrome not found; set CHROME=/path/to/chrome" >&2; exit 1; }
command -v magick >/dev/null || { echo "ImageMagick 7 (magick) not found" >&2; exit 1; }

# html basename (without lang prefix / .html)  ->  final store filename
store_name() {
  case "$1" in
    feature)        echo "feature-graphic_1024x500" ;;
    01_record)      echo "01_voice-to-text_1080x1920" ;;
    02_offline)     echo "02_works-offline_1080x1920" ;;
    03_handwriting) echo "03_handwriting_1080x1920" ;;
    03_ask)         echo "04_ask-your-notes_1080x1920" ;;
    04_tasks)       echo "05_tasks-reminders_1080x1920" ;;
    05_meeting)     echo "06_meeting-notes_1080x1920" ;;
    06_private)     echo "07_private_1080x1920" ;;
    07_organized)   echo "08_organized_1080x1920" ;;
    t1_handwriting) echo "tablet/01_handwriting_2560x1440" ;;
    t2_pdf)         echo "tablet/02_pdf-and-photos_2560x1440" ;;
    t3_record)      echo "tablet/03_record-while-writing_2560x1440" ;;
    t4_grid)        echo "tablet/04_all-notes_2560x1440" ;;
    t5_dark)        echo "tablet/05_dark-theme_2560x1440" ;;
    *) echo "unknown banner key: $1" >&2; return 1 ;;
  esac
}

# Per-invocation scratch dir: two concurrent runs sharing one _raw.png clobber each
# other and the loser dies on a missing file.
PNG=$(mktemp -d "${TMPDIR:-/tmp}/vaulto-play.XXXXXX")
trap 'rm -rf "$PNG"' EXIT

# Headless Chrome does not hand back a viewport of exactly --window-size: it comes
# back taller, and the surplus is painted with the html background. Resizing that
# capture to WxH used to squash the artwork vertically (17% on the feature graphic)
# and leave a flat band along the bottom edge. So: render deliberately taller, then
# crop the exact top-left W*dsf x H*dsf region — the design box — and downsample it.
render() { # html w h dsf out [out_w out_h]
  local html="$1" w="$2" h="$3" dsf="$4" out="$5" ow="${6:-$2}" oh="${7:-$3}"
  local rw=$((w * dsf)) rh=$((h * dsf))
  # --allow-file-access-from-files: the page loads the raw captures from ../raw/.
  "$CHROME" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
    --allow-file-access-from-files \
    --force-device-scale-factor="$dsf" --window-size="$w,$((h + 260))" \
    --virtual-time-budget=3000 \
    --screenshot="$PNG/_raw.png" "file://$PWD/html/$html" >/dev/null 2>&1

  local got; got=$(magick identify -format '%w %h' "$PNG/_raw.png")
  if [ "${got% *}" -lt "$rw" ] || [ "${got#* }" -lt "$rh" ]; then
    echo "  !! $html: capture ${got// /x} smaller than required ${rw}x${rh}" >&2
    exit 1
  fi

  magick "$PNG/_raw.png" -background '#F5F7FA' -flatten -alpha remove -alpha off \
    -crop "${rw}x${rh}+0+0" +repage \
    -filter Lanczos -resize "${ow}x${oh}!" \
    -strip -define png:color-type=2 -quality 96 "$out"
  rm -f "$PNG/_raw.png"
}

place() { # html w h dsf [out_w out_h]
  local f="$1" w="$2" h="$3" dsf="$4" ow="$5" oh="$6"
  local b lang key dir name
  b=$(basename "$f" .html)          # e.g. en_01_record  /  ru_feature
  lang=${b%%_*}                     # en | ru | de ...
  key=${b#*_}                       # 01_record | feature
  name=$(store_name "$key")
  dir="$ROOT/$lang"
  mkdir -p "$dir/tablet"
  render "$b.html" "$w" "$h" "$dsf" "$dir/$name.png" $ow $oh
  echo "  $lang/$name.png"
}

# The set is fully regenerated: drop the old PNGs so renamed / removed banners
# do not linger next to the new ones.
for d in "$ROOT"/??; do rm -f "$d"/*.png "$d"/tablet/*.png; done

for f in html/*_feature.html; do place "$f" 1024 500 4; done
for f in html/*_0*.html;      do place "$f" 1080 1920 3; done
for f in html/*_t[0-9]*.html; do place "$f" 1280 720 4 2560 1440; done

# ---- store icon: 512x512, fully opaque, 24-bit RGB ----
# Same artwork as the launcher icon (assets/icon.png) so the tile in Play matches
# the shortcut on the home screen; no rounding or shadow, Play applies its own mask.
# -type TrueColor is load-bearing: the source is black-on-transparent, so ImageMagick
# would otherwise emit a greyscale PNG (colour-type 0) and Play rejects those.
magick "$ROOT/../../assets/icon.png" -colorspace sRGB -resize 512x512 \
  -background white -alpha remove -alpha off \
  -type TrueColor -strip -define png:color-type=2 -quality 96 \
  "$ROOT/icon_512x512.png"
echo "  icon_512x512.png"

echo DONE
