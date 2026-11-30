# Video build progress (Remotion)

Updated: 2026-12-01 02:30 UTC+5

## Done
- Scaffold `video/remotion` (Remotion 4.0.544, @remotion/three, R3F 9, drei 10). Not in root workspaces. See README.md for all commands.
- VO measured: v1..v8 = 16.35 / 10.27 / 27.64 / 21.39 / 16.85 / 25.39 / 11.81 / 7.97 s (137.7 s). Scene = lead + VO + tail (`src/timing.ts`), total 171.1 s (2:51).
- Route Aktau → Bozzhyra from CLI (`safetrip assess`, 273.5 km, 351 min, sunset 17:48:57, no_coverage_long 74.8 km): `src/data/route.json`; Aktau → Beket-Ata (275.8 km, last fuel at km 165): `src/data/route-beket.json`.
- Terrain: `scripts/build-terrain.py` → `public/geo/` (gitignored).
- All 8 scenes built; stills checked (out/stills/*.jpg).
- Original music bed synthesised: `scripts/make-score.mjs` → `public/music/score.wav` (gitignored).
- Animatic 1280×720 15 fps rendering → `out/animatic.mp4` (first pass without music; recordings = placeholders).

## Recordings
- Drop `REC-xx.mp4` (or `.png`) into `public/rec/`; picked up automatically at the next render (Root.tsx calculateMetadata → getStaticFiles). Placeholders otherwise.

## Next
- When REC files land: stills check of phone shots, final render 1080p30 crf16 → loudnorm −14 LUFS → `out/remiel_demo_1080p.mp4` + poster.
