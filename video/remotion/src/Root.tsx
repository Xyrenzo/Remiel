import { getAudioDurationInSeconds, getImageDimensions, getVideoMetadata } from '@remotion/media-utils';
import { loadFont } from '@remotion/fonts';
import React from 'react';
import { CalculateMetadataFunction, Composition, getStaticFiles, staticFile } from 'remotion';
import { Main, type MainProps } from './Main';
import { REC_IDS, SCENES, type RecInfo, type SceneTiming } from './timing';

loadFont({ family: 'Golos Text', url: staticFile('fonts/golos-text-cyrillic-wght-normal.woff2'), weight: '400 900', unicodeRange: 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116' });
loadFont({ family: 'Golos Text', url: staticFile('fonts/golos-text-latin-wght-normal.woff2'), weight: '400 900' });

const calc: CalculateMetadataFunction<MainProps> = async ({ props }) => {
  const fps = props.draft ? 15 : 30;
  const scenes: SceneTiming[] = [];
  for (const s of SCENES) {
    const voDur = await getAudioDurationInSeconds(staticFile(s.vo));
    scenes.push({ id: s.id, vo: s.vo, lead: s.lead, voDur, tail: s.tail, dur: s.lead + voDur + s.tail });
  }
  const files = new Set(getStaticFiles().map((f) => f.name));
  const recs: Record<string, RecInfo> = {};
  for (const id of REC_IDS) {
    const mp4 = `rec/${id}.mp4`;
    const png = `rec/${id}.png`;
    if (files.has(mp4)) {
      try {
        const m = await getVideoMetadata(staticFile(mp4));
        recs[id] = { kind: 'video', src: mp4, dur: m.durationInSeconds, w: m.width, h: m.height };
        continue;
      } catch { /* fall through */ }
    }
    if (files.has(png)) {
      const d = await getImageDimensions(staticFile(png));
      recs[id] = { kind: 'image', src: png, dur: 0, w: d.width, h: d.height };
    }
  }
  const total = scenes.reduce((a, s) => a + Math.round(s.dur * fps), 0);
  return { fps, durationInFrames: total, props: { ...props, scenes, recs } };
};

export const RemotionRoot: React.FC = () => (
  <>
    <Composition
      id="Remiel"
      component={Main}
      width={1920}
      height={1080}
      fps={30}
      durationInFrames={30 * 175}
      defaultProps={{ draft: false, scenes: [], recs: {}, music: true } satisfies MainProps}
      calculateMetadata={calc}
    />
  </>
);
