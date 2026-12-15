#!/usr/bin/env python3
"""Speech-to-text benchmark for Vaulto Note.

Runs each engine config over a folder of clips (<id>.wav|m4a + <id>.txt reference,
optional <id>.lang) and reports WER, CER, wrong-language rate and speed.

  ./build.sh && ./make_synthetic.sh
  python3 run_eval.py data/synthetic --configs app-turbo,turbo-beam5
  python3 run_eval.py data/real --configs all --models-dir ~/models

Local configs use .build/whisper_eval (whisper.cpp with the app's parameters).
Cloud configs (openai-*) need OPENAI_API_KEY and --allow-cloud: they upload audio.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import unicodedata
import urllib.request
import uuid
from pathlib import Path

HERE = Path(__file__).resolve().parent
RUNNER = HERE / ".build" / "whisper_eval"
DEFAULT_MODELS = HERE / "models"

# Mirrors src/services/LocalWhisperService.ts. "app-*" = what the phone runs today
# (greedy, whisper.rn default threads, language as stored: "auto" by default).
CONFIGS: dict[str, dict] = {
    "app-tiny": {"model": "ggml-tiny.bin", "beam": 0, "lang": "auto"},
    "app-base": {"model": "ggml-base.bin", "beam": 0, "lang": "auto"},
    "app-turbo": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 0, "lang": "auto"},
    "turbo-beam5": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 5, "lang": "auto"},
    "turbo-lang": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 0, "lang": "ref"},
    "turbo-beam5-lang": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 5, "lang": "ref"},
    "base-beam5": {"model": "ggml-base.bin", "beam": 5, "lang": "auto"},
    "small-q5": {"model": "ggml-small-q5_1.bin", "beam": 0, "lang": "auto"},
    "small-q5-beam5": {"model": "ggml-small-q5_1.bin", "beam": 5, "lang": "auto"},
    "small-q5-lang": {"model": "ggml-small-q5_1.bin", "beam": 0, "lang": "ref"},
    # What the app does after 2026-12-15: "auto", and a second pass in the user's
    # language when the detected one is none of theirs (pickRetryLanguage).
    "base-retry": {"model": "ggml-base.bin", "beam": 0, "lang": "retry"},
    "tiny-retry": {"model": "ggml-tiny.bin", "beam": 0, "lang": "retry"},
    "ios-small": {"model": "ggml-small-q5_1.bin", "beam": 5, "lang": "retry"},
    "ios-turbo": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 5, "lang": "retry"},
    "android-small": {"model": "ggml-small-q5_1.bin", "beam": 0, "lang": "retry", "cpu": True},
    "tiny-beam5": {"model": "ggml-tiny.bin", "beam": 5, "lang": "auto"},
    "tiny-lang": {"model": "ggml-tiny.bin", "beam": 0, "lang": "ref"},
    "base-lang": {"model": "ggml-base.bin", "beam": 0, "lang": "ref"},
    # CPU only, like Android (whisper.rn uses the GPU on iOS alone).
    "cpu-base": {"model": "ggml-base.bin", "beam": 0, "lang": "auto", "cpu": True},
    "cpu-base-beam5": {"model": "ggml-base.bin", "beam": 5, "lang": "auto", "cpu": True},
    "cpu-small-q5": {"model": "ggml-small-q5_1.bin", "beam": 0, "lang": "auto", "cpu": True},
    "cpu-turbo": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 0, "lang": "auto", "cpu": True},
    "cpu-turbo-beam5": {"model": "ggml-large-v3-turbo-q5_0.bin", "beam": 5, "lang": "auto", "cpu": True},
    # Full-precision turbo is what the Mac app ships; handy when q5 is not downloaded.
    "mac-turbo": {"model": "ggml-large-v3-turbo.bin", "beam": 0, "lang": "auto"},
    "mac-turbo-beam5": {"model": "ggml-large-v3-turbo.bin", "beam": 5, "lang": "auto"},
    "large-v3": {"model": "ggml-large-v3.bin", "beam": 0, "lang": "auto"},
    "openai-gpt-transcribe": {"cloud": "gpt-transcribe"},
    "openai-whisper-1": {"cloud": "whisper-1"},
}

WORD_RE = re.compile(r"[\w']+", re.UNICODE)


def normalize(text: str) -> list[str]:
    text = unicodedata.normalize("NFKC", text).lower().replace("ё", "е")
    return WORD_RE.findall(text)


def edit_distance(a: list, b: list) -> int:
    prev = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        cur = [i] + [0] * len(b)
        for j, y in enumerate(b, 1):
            cur[j] = min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x != y))
        prev = cur
    return prev[-1]


def to_wav(path: Path, tmp: Path) -> Path:
    if path.suffix == ".wav":
        return path
    out = tmp / (path.stem + ".wav")
    subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", str(path),
                    "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", str(out)], check=True)
    return out


USER_LANGS = ["ru", "en"]


def pick_retry_language(detected: str | None, user_langs: list[str]) -> str | None:
    """Same rule as pickRetryLanguage in src/utils/whisperText.ts."""
    if not detected or not user_langs or detected in set(user_langs) | {"en"}:
        return None
    return next((code for code in user_langs if code != "en"), None)


def run_local(cfg: dict, wav: Path, lang: str, models: Path, threads: int, prompt: str) -> dict:
    if cfg["lang"] == "retry":
        out = run_local({**cfg, "lang": "auto"}, wav, lang, models, threads, prompt)
        retry = pick_retry_language(out.get("language"), USER_LANGS)
        if retry:
            again = run_local({**cfg, "lang": "ref"}, wav, retry, models, threads, prompt)
            again["ms"] += out["ms"]
            again["retried"] = True
            return again
        return out
    model = models / cfg["model"]
    if not model.exists():
        raise FileNotFoundError(f"model not found: {model}")
    language = lang if cfg["lang"] == "ref" else "auto"
    cmd = [str(RUNNER), "-m", str(model), "-f", str(wav), "-l", language, "-t", str(threads)]
    if cfg["beam"] > 1:
        cmd += ["--beam", str(cfg["beam"])]
    if prompt:
        cmd += ["--prompt", prompt]
    if cfg.get("cpu"):
        cmd.append("--cpu")
    out = subprocess.run(cmd, capture_output=True, text=True, check=True).stdout
    return json.loads(out.strip().splitlines()[-1])


def run_openai(model: str, path: Path, lang: str | None, prompt: str) -> dict:
    key = os.environ["OPENAI_API_KEY"]
    base = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    boundary = uuid.uuid4().hex
    fields = {"model": model}
    if lang:
        fields["language"] = lang
    if prompt:
        fields["prompt"] = prompt
    body = b""
    for k, v in fields.items():
        body += f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode()
    mime = "audio/wav" if path.suffix == ".wav" else "audio/mp4"
    body += (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{path.name}"\r\n'
             f"Content-Type: {mime}\r\n\r\n").encode() + path.read_bytes() + f"\r\n--{boundary}--\r\n".encode()
    req = urllib.request.Request(f"{base}/audio/transcriptions", data=body, method="POST", headers={
        "Authorization": f"Bearer {key}", "Content-Type": f"multipart/form-data; boundary={boundary}"})
    started = time.monotonic()
    with urllib.request.urlopen(req, timeout=120) as resp:
        data = json.loads(resp.read())
    return {"text": data.get("text", ""), "ms": (time.monotonic() - started) * 1000, "language": lang or ""}


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("dataset", type=Path)
    ap.add_argument("--configs", default="app-turbo,turbo-beam5,turbo-lang",
                    help="comma-separated names, or 'all'; known: " + ", ".join(CONFIGS))
    ap.add_argument("--models-dir", type=Path, default=Path(os.environ.get("STT_MODELS_DIR", DEFAULT_MODELS)))
    ap.add_argument("--threads", type=int, default=4, help="whisper.rn uses 4 on most phones")
    ap.add_argument("--prompt", default="", help="initial prompt / vocabulary")
    ap.add_argument("--allow-cloud", action="store_true", help="allow openai-* configs to upload audio")
    ap.add_argument("--filter", default="", help="only clips whose id contains this")
    ap.add_argument("--show-errors", action="store_true")
    ap.add_argument("--user-langs", default="ru,en", help="device languages for the *-retry configs")
    args = ap.parse_args()

    USER_LANGS[:] = [c.strip() for c in args.user_langs.split(",") if c.strip()]
    names = list(CONFIGS) if args.configs == "all" else [c.strip() for c in args.configs.split(",") if c.strip()]
    unknown = [n for n in names if n not in CONFIGS]
    if unknown:
        sys.exit(f"unknown configs: {unknown}")
    if any("cloud" in CONFIGS[n] for n in names) and not (args.allow_cloud and os.environ.get("OPENAI_API_KEY")):
        sys.exit("cloud configs need OPENAI_API_KEY and --allow-cloud")
    if any("cloud" not in CONFIGS[n] for n in names) and not RUNNER.exists():
        sys.exit("run ./build.sh first")

    clips = sorted(p for p in args.dataset.iterdir()
                   if p.suffix in {".wav", ".m4a", ".mp3", ".aac"} and p.with_suffix(".txt").exists()
                   and args.filter in p.stem)
    if not clips:
        sys.exit(f"no clips with .txt references in {args.dataset}")

    results_dir = HERE / "results"
    results_dir.mkdir(exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    rows = []
    with tempfile.TemporaryDirectory() as tmpdir:
        tmp = Path(tmpdir)
        for name in names:
            cfg = CONFIGS[name]
            agg = {"err": 0, "words": 0, "cerr": 0, "chars": 0, "ms": 0.0, "audio": 0.0, "badlang": 0, "n": 0, "fail": 0}
            for clip in clips:
                ref = clip.with_suffix(".txt").read_text().strip()
                lang_file = clip.with_suffix(".lang")
                lang = lang_file.read_text().strip() if lang_file.exists() else ""
                try:
                    if "cloud" in cfg:
                        out = run_openai(cfg["cloud"], clip, None, args.prompt)
                    else:
                        out = run_local(cfg, to_wav(clip, tmp), lang or "auto", args.models_dir, args.threads, args.prompt)
                except FileNotFoundError as e:
                    print(f"skip {name}: {e}", file=sys.stderr)
                    agg["fail"] = len(clips)
                    break
                except Exception as e:  # noqa: BLE001 - keep going, report the failure
                    print(f"{name} {clip.name}: {e}", file=sys.stderr)
                    agg["fail"] += 1
                    continue
                hyp_w, ref_w = normalize(out["text"]), normalize(ref)
                err = edit_distance(ref_w, hyp_w)
                cerr = edit_distance(list(" ".join(ref_w)), list(" ".join(hyp_w)))
                agg["err"] += err
                agg["words"] += len(ref_w)
                agg["cerr"] += cerr
                agg["chars"] += len(" ".join(ref_w))
                agg["ms"] += out.get("ms", 0)
                agg["audio"] += out.get("audio_s", 0)
                agg["n"] += 1
                if lang and out.get("language") and out["language"] != lang:
                    agg["badlang"] += 1
                rows.append({"config": name, "clip": clip.stem, "ref": ref, "hyp": out["text"].strip(),
                             "wer": err / max(1, len(ref_w)), "ms": out.get("ms"), "language": out.get("language"),
                             "avg_p": out.get("avg_p")})
                if args.show_errors and err:
                    print(f"  [{name}] {clip.stem}: WER {err / max(1, len(ref_w)):.0%}\n    ref: {ref}\n    hyp: {out['text'].strip()}")
            if agg["n"]:
                rtf = agg["ms"] / 1000 / agg["audio"] if agg["audio"] else float("nan")
                print(f"{name:22} WER {agg['err'] / agg['words']:6.1%}  CER {agg['cerr'] / agg['chars']:6.1%}  "
                      f"wrong-lang {agg['badlang']:2}/{agg['n']}  RTF {rtf:5.2f}  fails {agg['fail']}", flush=True)

    out_path = results_dir / f"{stamp}.json"
    out_path.write_text(json.dumps(rows, ensure_ascii=False, indent=1))
    print(f"details: {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
