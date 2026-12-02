"""Shared design pieces for the Google Play banners: Inter, the real app logo, real
Material icons (chips / eyebrows), theme tokens and the Android handset frame that
the real emulator screenshots are placed into."""
import base64, os, json

HERE = os.path.dirname(os.path.abspath(__file__))
FONTDIR = os.path.join(HERE, "fonts")

# ---------------- Fonts (Inter: latin, latin-ext, vietnamese, cyrillic) ----------------
def _font_face():
    faces = []
    RANGES = {
        "latin": "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,"
                 "U+2000-206F,U+2074,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
        "cyrillic": "U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116",
        # cs/hu/pl/ro/sk/tr/... and Vietnamese (ranges as published by @fontsource/inter)
        "latin-ext": "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,"
                     "U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
        "vietnamese": "U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,"
                      "U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB",
    }
    for sub, rng in RANGES.items():
        for w in (400, 500, 600, 700, 800, 900):
            p = os.path.join(FONTDIR, f"{sub}-{w}-normal.woff2")
            b = base64.b64encode(open(p, "rb").read()).decode()
            faces.append(f"@font-face{{font-family:'Inter';font-style:normal;font-weight:{w};"
                         f"font-display:block;src:url(data:font/woff2;base64,{b}) format('woff2');"
                         f"unicode-range:{rng};}}")
    return "\n".join(faces)

FONT_FACE = _font_face()

# ---------------- Real theme tokens (src/theme/colors.ts) ----------------
BG        = "#F8F9FA"   # background
BG2       = "#E9ECEF"   # backgroundSecondary
SURFACE   = "#FFFFFF"
INK       = "#1A1A1A"   # text
INK2      = "#6C757D"   # textSecondary
INK3      = "#ADB5BD"   # textTertiary
MUTED     = "#CED4DA"   # textMuted
PRIMARY   = "#0066FF"
PRIMARYD  = "#0052CC"
GREEN     = "#10B981"   # accentGreen
PURPLE    = "#8B5CF6"   # accentPurple
YELLOW    = "#FFC107"
ORANGE    = "#F59E0B"   # warning
RED       = "#DC3545"   # error
BORDER    = "#DEE2E6"

# page-level marketing tokens
CANVAS    = "#F5F7FA"
HEAD_INK  = "#0E1116"

# ---------------- Real logo (extracted from assets/icon.png, pure black) ----------------
_LOGO_B64 = base64.b64encode(open(os.path.join(HERE, "logo_black.png"), "rb").read()).decode()
# intrinsic size 1499 x 2208 -> ratio w/h
_LOGO_RATIO = 1499 / 2208
def logo(h, color=None):
    """Real app logo at pixel height h. color!=None tints it (via filter) else natural black."""
    w = round(h * _LOGO_RATIO, 1)
    filt = ""
    if color == "white":
        filt = "filter:brightness(0) invert(1);"
    return (f'<img src="data:image/png;base64,{_LOGO_B64}" alt="Vaulto Note" '
            f'style="height:{h}px;width:{w}px;display:block;{filt}">')

def wordmark(size=30, color=INK, sub=PRIMARY):
    return (f'<span style="font-weight:800;font-size:{size}px;letter-spacing:-.03em;color:{color}">'
            f'Vaulto<span style="color:{sub}"> Note</span></span>')

# ---------------- Real Material icons (exact SVG paths from the app's icon sets) ----------------
_ICONS = json.load(open(os.path.join(HERE, "icons.json")))
def ic(name, size=24, color=INK, cls="mi"):
    key = f"{cls}_{name}"
    inner = _ICONS.get(key)
    if inner is None:
        raise KeyError(f"icon not found: {key}")
    return (f'<svg width="{size}" height="{size}" viewBox="0 0 24 24" fill="{color}" '
            f'style="display:block;flex:none">{inner}</svg>')

# ---------------- Phone geometry (Android / Pixel-class, not iPhone) ----------------
# 412x915 dp viewport; a 1080x2400 capture scales into it exactly (20:9).
SCREEN_W = 412
SCREEN_H = 915
# tablet: 2560x1600 capture into a 16:10 viewport
TAB_W = 800
TAB_H = 500

def base_css():
    return FONT_FACE + f"""
*{{margin:0;padding:0;box-sizing:border-box}}
html,body{{font-family:'Inter','Hiragino Sans','PingFang SC','Kohinoor Devanagari','Geeza Pro','Apple SD Gothic Neo','Thonburi','Arial Hebrew',sans-serif;-webkit-font-smoothing:antialiased;text-rendering:geometricPrecision;background:{CANVAS}}}
img{{-webkit-user-drag:none}}
.stage{{position:relative;overflow:hidden;background:{CANVAS}}}
.glow{{position:absolute;border-radius:50%;pointer-events:none}}

/* device — Android hardware: flat-ish corners, centre punch-hole */
.phone{{position:relative;width:{SCREEN_W+24}px;height:{SCREEN_H+24}px;background:#0B0D10;border-radius:50px;padding:12px;
  box-shadow:0 2px 5px rgba(11,13,16,.10),0 50px 90px -28px rgba(14,32,74,.34),0 16px 34px -14px rgba(11,13,16,.22);}}
.screen{{position:relative;width:{SCREEN_W}px;height:{SCREEN_H}px;background:{BG};border-radius:39px;overflow:hidden}}
.punch{{position:absolute;top:13px;left:50%;transform:translateX(-50%);width:12px;height:12px;background:#0B0D10;border-radius:50%;z-index:50}}
.row{{display:flex;align-items:center}}
/* device — Android tablet, landscape, centre camera on the long bezel */
.tablet{{position:relative;width:{TAB_W+32}px;height:{TAB_H+32}px;background:#0B0D10;border-radius:30px;padding:16px;
  box-shadow:0 2px 5px rgba(11,13,16,.10),0 50px 90px -28px rgba(14,32,74,.34),0 16px 34px -14px rgba(11,13,16,.22);}}
.tscreen{{position:relative;width:{TAB_W}px;height:{TAB_H}px;background:{BG};border-radius:14px;overflow:hidden}}
.tcam{{position:absolute;top:6px;left:50%;transform:translateX(-50%);width:6px;height:6px;background:#2a2e35;border-radius:50%}}
"""
