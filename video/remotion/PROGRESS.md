# Video build progress (Remotion)

Updated: 2026-12-01 02:15 UTC+5

## Done
- Scaffold `video/remotion` (Remotion 4.0.544, @remotion/three, R3F 9, drei 10). Not in root workspaces.
- VO measured: v1..v8 = 16.35 / 10.27 / 27.64 / 21.39 / 16.85 / 25.39 / 11.81 / 7.97 s (137.7 s). Scene = lead + VO + tail (`src/timing.ts`), total ≈ 2:53.
- Route Aktau → Bozzhyra from CLI (`safetrip assess`, 273.5 km, 351 min, sunset 17:48:57, no_coverage_long 74.8 km): `src/data/route.json`; Aktau → Beket-Ata (275.8 km, last fuel at km 165): `src/data/route-beket.json`.
- Terrain: `scripts/build-terrain.py` → `public/geo/` (gitignored): region 1280×480 DEM + 4096 px z11 mosaic; Bozzhyra 640×560 + z13 mosaic.
- Scene 1 renders (stills checked).

## Next
- Scenes 2–8, music bed, animatic 720p15 → out/animatic.mp4.

## Re-run data
See README.md in this folder.
