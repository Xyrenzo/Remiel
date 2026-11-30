import React from 'react';
import { AbsoluteFill, Audio, getStaticFiles, interpolate, Sequence, staticFile, useVideoConfig } from 'remotion';
import { C } from './theme';
import type { RecInfo, SceneTiming } from './timing';
import { S1 } from './scenes/S1';
import { S2 } from './scenes/S2';
import { S3 } from './scenes/S3';
import { S4 } from './scenes/S4';
import { S5 } from './scenes/S5';
import { S6 } from './scenes/S6';
import { S7 } from './scenes/S7';
import { S8 } from './scenes/S8';

export type MainProps = { draft: boolean; scenes: SceneTiming[]; recs: Record<string, RecInfo>; music: boolean };
export type SceneProps = { s: SceneTiming; recs: Record<string, RecInfo>; draft: boolean };

const COMPONENTS: Record<string, React.FC<SceneProps>> = { s1: S1, s2: S2, s3: S3, s4: S4, s5: S5, s6: S6, s7: S7, s8: S8 };

export const Main: React.FC<MainProps> = ({ scenes, recs, draft, music }) => {
  const { fps, durationInFrames } = useVideoConfig();
  let from = 0;
  const voWindows: [number, number][] = [];
  const seqs = scenes.map((s) => {
    const len = Math.round(s.dur * fps);
    const Comp = COMPONENTS[s.id];
    const voFrom = from + Math.round(s.lead * fps);
    voWindows.push([voFrom, voFrom + Math.round(s.voDur * fps)]);
    const el = (
      <Sequence key={s.id} from={from} durationInFrames={len} name={s.id}>
        <Comp s={s} recs={recs} draft={draft} />
        <Sequence from={Math.round(s.lead * fps)} layout="none" name={`${s.id}-vo`}>
          <Audio src={staticFile(s.vo)} volume={1} />
        </Sequence>
      </Sequence>
    );
    from += len;
    return el;
  });
  const hasMusic = music && getStaticFiles().some((f) => f.name === 'music/score.wav');
  // music ducks under the voice (−10 dB), fades in and out
  const musicVol = (f: number) => {
    const d = Math.min(...voWindows.map(([a, b]) => (f < a ? a - f : f > b ? f - b : 0)));
    const base = interpolate(d, [0, fps * 0.6], [0.32, 1], { extrapolateRight: 'clamp' });
    const fadeIn = interpolate(f, [0, fps * 2], [0, 1], { extrapolateRight: 'clamp' });
    const fadeOut = interpolate(f, [durationInFrames - fps * 4, durationInFrames - 2], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
    return 0.55 * base * fadeIn * fadeOut;
  };
  return (
    <AbsoluteFill style={{ background: C.night }}>
      {seqs}
      {hasMusic ? <Audio src={staticFile('music/score.wav')} volume={musicVol} /> : null}
    </AbsoluteFill>
  );
};
