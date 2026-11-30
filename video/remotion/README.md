# REMIEL demo video (Remotion)

Separate npm project, not part of the product workspaces. Product code is read only.

## Inputs (gitignored, regenerate or copy)

| Path | What | How |
|---|---|---|
| `public/vo/v1.mp3 … v8.mp3` | voice-over (scenes 1–8) | copy from `video/audios/` |
| `public/rec/REC-01.mp4 … REC-12.mp4` (or `.png`) | phone screen recordings (`video/assets.md`) | if a file is missing, the emulator placeholder from `public/placeholders/` is used automatically |
| `public/geo/*` | heightmaps + satellite mosaics | `scripts/build-terrain.py` |
| `public/music/score.wav` | original synthesised ambient bed | `node scripts/make-score.mjs 176` |

## Data

```bash
# from the repo root: route Aktau -> Bozzhyra and Aktau -> Beket-Ata from the REMIEL CLI (read-only)
node apps/cli/src/main.ts assess --trips video/remotion/scripts/route-trip.jsonl --out $TMP/assess.jsonl
node video/remotion/scripts/export-route.mjs $TMP/assess.jsonl route.json
node apps/cli/src/main.ts assess --trips video/remotion/scripts/route-trip-beket.jsonl --out $TMP/assess-beket.jsonl
ZONE_KM=1 node video/remotion/scripts/export-route.mjs $TMP/assess-beket.jsonl route-beket.json
# terrain (needs a Python with rasterio + Pillow, e.g. the MAP-TERRAIN venv)
<venv>/Scripts/python.exe video/remotion/scripts/build-terrain.py
```

## Render

```bash
cd video/remotion
npm ci
cp ../audios/v*.mp3 public/vo/
node scripts/make-score.mjs 176
# animatic 1280x720 15 fps
npx remotion render Remiel out/animatic.mp4 --scale=0.6666666666666666 --props='{"draft":true}' --concurrency=4
# final 1920x1080 30 fps
npx remotion render Remiel out/remiel_raw.mp4 --codec=h264 --crf=16 --concurrency=4
# loudness −14 LUFS, AAC 192k, faststart; poster
npx remotion ffmpeg -y -i out/remiel_raw.mp4 -c:v copy -af loudnorm=I=-14:TP=-1.5:LRA=11 -ar 48000 -c:a aac -b:a 192k -movflags +faststart out/remiel_demo_1080p.mp4
npx remotion still Remiel out/remiel_demo_poster.png --frame=<frame>
```

Scene lengths follow the measured voice-over (`calculateMetadata` in `src/Root.tsx`): scene = lead + VO + tail (`src/timing.ts`).
