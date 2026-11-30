# User feedback 30.11 09:10 (device test on the real phone) — binding for all streams

Phone used by the user for testing (not the design target): CPH2591, Android 15, MediaTek MT6769 (Helio G85), **3.8 GB RAM**, arm64. Connected by USB (adb serial `BUWOJ75DI7NNOF7P`). Only the MOBILE-UX stream uses adb/Gradle.

Fixed by orchestrator (20935b3): release APK crashed at launch (`MainActivity.isResumed()` overrode a final Activity method → LinkageError). Same method was used on trip start.

User feedback (paraphrased, priorities in order):
1. **UI/UX design is ugly.** Needs a real, coherent, modern design for a traveller in the steppe.
2. **"Everything is simulated, that won't do."** Default flows must use real data: real GPS position, real places from the KB, real routes on the region graph. Demo/simulator content must not be the default experience (keep it only behind a developer/settings switch and in tests).
3. **Remove the training T-001 scenario (nodes A, B, C) from the app.** T-001 stays in CLI tests (ТЗ golden), not in the UI.
4. **"Connection may drop" shows elevated risk although there is a lot of water and a good car — that is not a risk.** `no_coverage_long` is a ТЗ factor (§4.5, yellow), so the competition CLI output must not change. In the app, present it honestly as a preparation item ("no signal for N km — offline SOS ready, tell someone your check-in time"), not as danger; the level wording must explain why, and show which factors drive the level.
5. **The OSM map is poor; you cannot orient yourself off-road in the hills.** Wanted: Yandex map from the navigator, offline. Yandex MapKit offline maps require a paid licence (https://yandex.com/maps-api/docs/mapkit/android/generated/tutorials/map_offline.html, https://yandex.com/dev/commercial/doc/en/concepts/mapkit) — not possible for us now. Instead: offline terrain (hillshade + contour lines from an open DEM), satellite imagery with an open licence, a better topographic style that shows tracks and paths.
6. **Map markers look random.** Use one consistent, recognisable icon set with a legend.
7. **Trip from Aktau to Beket-Ata shows the whole road from the city as "no coverage".** The coverage layer is a crude 5–10 km settlement buffer (`confidence: low`). Needs real data (OpenCelliD cell towers when the user provides a token, OSM communication masts, operator coverage info if openly licensed) and honest confidence.
8. **No weather prediction.** Fetch a forecast before departure while online and cache it; show its age offline; use climatology when nothing is cached.
9. **No LLM.** User clarification (30.11 ~09:50): *do not optimise for the user's own phone*. The key requirement is an **LLM model that can be downloaded to a phone and prompted offline** (free prompts, offline chat), for typical modern phones (6–8 GB RAM). Online LLM answers when connected are an optional extra (user offered API keys; keys never in the APK or git).
10. **No offline maps** worth using (see 5).

Schedule after the deadline extension (deadline 01.12 12:00): feature freeze **01.12 03:00**, verification 06:00, release 09:00, submission 11:00.
