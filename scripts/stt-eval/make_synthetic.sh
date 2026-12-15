#!/bin/bash
# Builds a synthetic test set from sentences.tsv with macOS voices (say), in a clean
# and a noisy variant. It is a smoke test for the pipeline, not a substitute for real
# recordings: put those in data/real/<id>.(m4a|wav) with <id>.txt next to them.
set -euo pipefail
cd "$(dirname "$0")"
OUT=data/synthetic
mkdir -p "$OUT"
tail -n +2 sentences.tsv | while IFS=$'\t' read -r id voice lang text; do
  say -v "$voice" -o "$OUT/$id.aiff" "$text"
  # Phone-like: 16 kHz mono with half a second of silence around the speech.
  ffmpeg -loglevel error -y -i "$OUT/$id.aiff" \
    -af "adelay=500,apad=pad_dur=0.5" -ar 16000 -ac 1 -c:a pcm_s16le "$OUT/$id.wav"
  # Same clip with street-like noise at roughly 10 dB SNR.
  ffmpeg -loglevel error -y -i "$OUT/$id.wav" \
    -f lavfi -i "anoisesrc=color=brown:amplitude=0.05:sample_rate=16000" \
    -filter_complex "[0][1]amix=inputs=2:duration=first:normalize=0" \
    -ar 16000 -ac 1 -c:a pcm_s16le "$OUT/$id-noisy.wav"
  printf '%s\n' "$text" > "$OUT/$id.txt"
  printf '%s\n' "$text" > "$OUT/$id-noisy.txt"
  printf '%s\n' "$lang" > "$OUT/$id.lang"
  printf '%s\n' "$lang" > "$OUT/$id-noisy.lang"
  rm "$OUT/$id.aiff"
done
echo "$(ls "$OUT"/*.wav | wc -l | tr -d ' ') clips in $OUT"
