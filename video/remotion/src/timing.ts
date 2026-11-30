// Scene = lead (silence before voice) + voice-over + tail. Voice durations are measured at
// render time (calculateMetadata), so the cut follows the recorded narration.
export const SCENES = [
  { id: 's1', vo: 'vo/v1.mp3', lead: 1.8, tail: 2.2 },
  { id: 's2', vo: 'vo/v2.mp3', lead: 0.9, tail: 2.0 },
  { id: 's3', vo: 'vo/v3.mp3', lead: 0.8, tail: 2.4 },
  { id: 's4', vo: 'vo/v4.mp3', lead: 0.9, tail: 2.4 },
  { id: 's5', vo: 'vo/v5.mp3', lead: 1.0, tail: 2.8 },
  { id: 's6', vo: 'vo/v6.mp3', lead: 0.8, tail: 3.0 },
  { id: 's7', vo: 'vo/v7.mp3', lead: 0.8, tail: 4.6 },
  { id: 's8', vo: 'vo/v8.mp3', lead: 0.6, tail: 6.4 },
] as const;

export type SceneTiming = { id: string; vo: string; lead: number; voDur: number; tail: number; dur: number };

// Screen recordings REC-01..REC-12 (assets.md). Each id may exist as public/rec/REC-xx.mp4 or .png;
// otherwise a placeholder from docs/screenshots (copied to public/placeholders) is used.
export const REC_IDS = ['REC-01', 'REC-02', 'REC-03', 'REC-04', 'REC-05', 'REC-06', 'REC-07', 'REC-08', 'REC-09', 'REC-10', 'REC-11', 'REC-12'] as const;
export type RecId = (typeof REC_IDS)[number];
export type RecInfo = { kind: 'video' | 'image' | 'placeholder'; src: string; dur: number; w: number; h: number };
export const PLACEHOLDER: Record<RecId, string> = {
  'REC-01': 'placeholders/mobile-ux2-emu-01-plan-weather.png',
  'REC-02': 'placeholders/mobile-ux2-emu-01-plan-weather.png',
  'REC-03': 'placeholders/mobile-ux2-emu-01-plan-weather.png',
  'REC-04': 'placeholders/mobile-ux2-emu-03-risk.png',
  'REC-05': 'placeholders/mobile-ux2-emu-03-risk.png',
  'REC-06': 'placeholders/mobile-ux2-emu-40-kk-plan.png',
  'REC-07': 'placeholders/mobile-ux2-emu-32-chat.png',
  'REC-08': 'placeholders/mobile-ux2-emu-32-chat.png',
  'REC-09': 'placeholders/mobile-ux2-emu-32-chat.png',
  'REC-10': 'placeholders/mobile-ux2-emu-22-trip-armed.png',
  'REC-11': 'placeholders/mobile-ux2-emu-22-trip-armed.png',
  'REC-12': 'placeholders/mobile-ux2-emu-11-map-bozzhyra-terrain.png',
};
