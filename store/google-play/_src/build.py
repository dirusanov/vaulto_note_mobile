"""Builds the Google Play banner HTML: marketing copy + a REAL emulator screenshot
(raw/<lang>/<key>.png, 1080x2400) inside an Android handset frame.

    python3 build.py   # writes html/*.html, then run: bash render.sh
"""
import os
from common import (base_css, logo, wordmark, ic, INK2, PRIMARY, GREEN, PURPLE,
                    BORDER, SURFACE, HEAD_INK)

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "html"); os.makedirs(OUT, exist_ok=True)
RAW = os.path.join(HERE, "raw")

# ---------------- banner copy: see copy.py (10 app languages) ----------------
from copy_text import PHONE, PHONE_KEYS, TABLET, TABLET_KEYS, FG as FG_COPY, LANGS as APP_LANGS
from copy_more import PHONE_MORE, TABLET_MORE, FG_MORE
# 10 app languages (own raw captures where shot) + 19 more Play listing locales (English UI inside the frame)
PHONE = {**PHONE, **PHONE_MORE}; TABLET = {**TABLET, **TABLET_MORE}; FG_COPY = {**FG_COPY, **FG_MORE}
LANGS = APP_LANGS + list(PHONE_MORE)

# per banner key: (accent, (icon set, icon))
STYLE = {
 "01_record": (PRIMARY, ("mi", "mic")), "02_offline": (GREEN, ("mc", "cloud_off_outline")),
 "03_handwriting": (PRIMARY, ("mi", "edit")), "03_ask": (PURPLE, ("mi", "auto_awesome")),
 "04_tasks": (PRIMARY, ("mi", "check_box")), "05_meeting": (PURPLE, ("mi", "auto_awesome")),
 "06_private": (GREEN, ("mi", "lock")), "07_organized": (PRIMARY, ("mi", "search")),
 "t1_handwriting": (PRIMARY, ("mi", "edit")), "t2_pdf": (GREEN, ("mi", "border_color")),
 "t3_record": (PURPLE, ("mi", "mic")), "t4_grid": (PRIMARY, ("mi", "push_pin")),
 "t5_dark": (PURPLE, ("mi", "auto_awesome")),
}
BANNERS = {l: [(k,) + STYLE[k] + PHONE[l][i] for i, k in enumerate(PHONE_KEYS)] for l in LANGS}
FG = {l: (FG_COPY[l][0], FG_COPY[l][1],
          [("mi", "mic", FG_COPY[l][2][0]), ("mi", "edit", FG_COPY[l][2][1]), ("mc", "cloud_off_outline", FG_COPY[l][2][2])],
          "03_handwriting") for l in LANGS}
RTL = {"ar", "iw-IL"}
TIGHT = {"en", "ru", "de", "es", "fr", "pt", "es-419", "cs-CZ", "da-DK", "fi-FI", "hu-HU", "id", "it-IT", "nl-NL",
         "no-NO", "pl-PL", "ro", "sk", "sv-SE", "tr-TR", "uk"}   # scripts that take negative tracking

def raw_lang(lang):
    for l in (lang, lang.split("-")[0]):   # es-419 -> es screens
        if os.path.isdir(os.path.join(RAW, l)):
            return l
    return "en"

def track(lang, em):
    return f"{em}em" if lang in TIGHT else "0"

def rgba(hexc, a):
    h = hexc.lstrip("#"); r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
    return f"rgba({r},{g},{b},{a})"

def page(w, h, body, lang="en"):
    d = "rtl" if lang in RTL else "ltr"
    return f"""<!doctype html><html lang="{lang}" dir="{d}"><head><meta charset="utf-8"><style>
{base_css()}
body{{width:{w}px;height:{h}px}}
</style></head><body>{body}</body></html>"""

def raw_src(lang, key):
    path = os.path.join(RAW, raw_lang(lang), f"{key}.png")
    if not os.path.exists(path):   # e.g. phone frames not shot in this language yet -> English capture
        path = os.path.join(RAW, "en", f"{key}.png")
    if not os.path.exists(path):
        raise FileNotFoundError(f"missing raw capture: {path}")
    return os.path.relpath(path, OUT)

def phone(lang, key):
    """Android handset with the real 1080x2400 capture as its screen. The capture
    already has the real status bar and gesture handle, so nothing is drawn on top
    except the camera punch-hole."""
    return (f'<div class="phone"><div class="punch"></div><div class="screen">'
            f'<img src="{raw_src(lang, key)}" style="width:100%;height:100%;object-fit:cover;display:block">'
            f'</div></div>')

# ---------------- 1080x1920 banner ----------------
def build_banner(lang, spec):
    key, accent, (icls, iname), eyebrow, title, sub = spec
    side = "right" if lang in RTL else "left"
    body = f"""
<div class="stage" style="width:1080px;height:1920px">
  <div class="glow" style="width:880px;height:880px;top:-300px;right:-240px;background:radial-gradient(circle,{rgba(accent,.15)},transparent 66%)"></div>
  <div class="glow" style="width:820px;height:820px;bottom:-360px;left:-300px;background:radial-gradient(circle,{rgba(accent,.09)},transparent 68%)"></div>

  <div style="position:absolute;top:70px;left:84px;display:flex;align-items:center;gap:13px">
    {logo(40)}{wordmark(29)}
  </div>

  <div style="position:absolute;top:166px;left:84px;right:84px">
    <span style="display:inline-flex;align-items:center;gap:9px;background:{rgba(accent,.12)};color:{accent};padding:11px 18px;border-radius:100px;font-size:22px;font-weight:800;letter-spacing:{'.13em' if lang in TIGHT else '0'}">{ic(iname,20,accent,icls)}{eyebrow}</span>
    <div style="font-weight:800;font-size:96px;line-height:1.0;letter-spacing:{track(lang,-.045)};color:{HEAD_INK};margin-top:24px">
      {title[0]}<br><span style="color:{accent}">{title[1]}</span></div>
    <div style="font-weight:500;font-size:31px;line-height:1.4;color:{INK2};margin-top:22px;max-width:900px">{sub}</div>
  </div>

  <div style="position:absolute;top:618px;left:50%;transform:translateX(-50%) scale(1.3);transform-origin:top center">
    {phone(lang, key)}
  </div>
</div>"""
    fn = os.path.join(OUT, f"{lang}_{key}.html")
    open(fn, "w").write(page(1080, 1920, body, lang))
    return fn

# ---------------- 1024x500 feature graphic ----------------
def build_feature(lang):
    title, sub, chips, key = FG[lang]
    chip_html = ""
    for icls, nm, tx in chips:
        col = GREEN if nm in ("lock", "cloud_off_outline") else PRIMARY
        chip_html += (f'<span style="display:inline-flex;align-items:center;gap:8px;background:{SURFACE};'
                      f'border:1px solid {BORDER};color:{HEAD_INK};padding:9px 15px;border-radius:100px;'
                      f'font-size:18px;font-weight:700;margin-right:11px;vertical-align:middle;'
                      f'box-shadow:0 8px 20px -14px rgba(14,32,74,.3)">{ic(nm,18,col,icls)}{tx}</span>')
    body = f"""
<div class="stage" style="width:1024px;height:500px">
  <div class="glow" style="width:620px;height:620px;top:-250px;right:10px;background:radial-gradient(circle,{rgba(PRIMARY,.14)},transparent 66%)"></div>
  <div class="glow" style="width:520px;height:520px;bottom:-300px;left:-160px;background:radial-gradient(circle,{rgba(GREEN,.10)},transparent 68%)"></div>

  <!-- Play re-crops the feature graphic (16:9 .. 4:3) in collections, charts and
       search, so all type stays inside the intersection of both documented safe
       zones: x 82..942, y 50..450. Only the phone is allowed to bleed off-edge. -->
  <div style="position:absolute;top:56px;left:92px;width:560px">
    <div style="display:flex;align-items:center;gap:12px;margin-bottom:24px">{logo(40)}{wordmark(30)}</div>
    <div style="font-weight:800;font-size:56px;line-height:1.0;letter-spacing:{track(lang,-.045)};color:{HEAD_INK}">
      {title[0]}<br><span style="color:{PRIMARY}">{title[1]}</span></div>
    <div style="font-weight:500;font-size:22px;line-height:1.38;color:{INK2};margin-top:20px;max-width:520px">{sub}</div>
    <div style="margin-top:30px;line-height:0;white-space:nowrap">{chip_html}</div>
  </div>

  <div style="position:absolute;right:-30px;top:56px;transform:rotate(-6deg) scale(.70);transform-origin:top right">
    <div style="filter:drop-shadow(0 40px 70px rgba(14,32,74,.34))">{phone(lang, key)}</div>
  </div>
</div>"""
    fn = os.path.join(OUT, f"{lang}_feature.html")
    open(fn, "w").write(page(1024, 500, body, lang))
    return fn

# ---------------- tablet: Android tablet frame, 2560x1600 capture ----------------
TAB_W, TAB_H = 800, 500   # css px, 16:10 like the 2560x1600 capture

def tablet(lang, key):
    return (f'<div class="tablet"><div class="tcam"></div><div class="tscreen">'
            f'<img src="{raw_src(lang, key)}" style="width:100%;height:100%;object-fit:cover;display:block">'
            f'</div></div>')

def build_tablet(lang, i, key):
    accent, (icls, iname) = STYLE[key]
    eyebrow, title, sub = TABLET[lang][i]
    rtl = lang in RTL
    text_side = "right" if rtl else "left"
    dev_side = "left" if rtl else "right"
    body = f"""
<div class="stage" style="width:1280px;height:720px">
  <div class="glow" style="width:760px;height:760px;top:-300px;{dev_side}:-160px;background:radial-gradient(circle,{rgba(accent,.15)},transparent 66%)"></div>
  <div class="glow" style="width:620px;height:620px;bottom:-330px;{text_side}:-220px;background:radial-gradient(circle,{rgba(accent,.09)},transparent 68%)"></div>
  <div style="position:absolute;top:64px;{text_side}:64px;width:340px;text-align:{'right' if rtl else 'left'}">
    <div style="display:flex;align-items:center;gap:10px;{'justify-content:flex-end' if rtl else ''}">{logo(30)}{wordmark(22)}</div>
    <div style="margin-top:62px"><span style="display:inline-flex;align-items:center;gap:7px;background:{rgba(accent,.12)};color:{accent};padding:8px 13px;border-radius:100px;font-size:14px;font-weight:800;letter-spacing:{'.12em' if lang in TIGHT else '0'}">{ic(iname,15,accent,icls)}{eyebrow}</span></div>
    <div style="font-weight:800;font-size:50px;line-height:1.04;letter-spacing:{track(lang,-.04)};color:{HEAD_INK};margin-top:18px">
      {title[0]}<br><span style="color:{accent}">{title[1]}</span></div>
    <div style="font-weight:500;font-size:20px;line-height:1.42;color:{INK2};margin-top:18px">{sub}</div>
  </div>
  <div style="position:absolute;top:{(720 - TAB_H - 32) // 2}px;{dev_side}:40px">{tablet(lang, key)}</div>
</div>"""
    fn = os.path.join(OUT, f"{lang}_{key}.html")
    open(fn, "w").write(page(1280, 720, body, lang))
    return fn

if __name__ == "__main__":
    for old in os.listdir(OUT):
        if old.endswith(".html"):
            os.remove(os.path.join(OUT, old))
    files = []
    for lang in LANGS:
        files.append(build_feature(lang))
        for spec in BANNERS[lang]:
            files.append(build_banner(lang, spec))
        for i, key in enumerate(TABLET_KEYS):
            files.append(build_tablet(lang, i, key))
    print(f"{len(files)} files")
