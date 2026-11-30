import React from 'react';
import { AbsoluteFill, Easing, Img, interpolate, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useVideoConfig, Freeze } from 'remotion';
import { C, FONT } from './theme';
import { PLACEHOLDER, type RecId, type RecInfo } from './timing';

export const ease = Easing.bezier(0.22, 1, 0.36, 1);
export const easeInOut = Easing.bezier(0.65, 0, 0.35, 1);

/** Seconds since the start of the current Sequence. */
export function useSec(): number {
  const f = useCurrentFrame();
  const { fps } = useVideoConfig();
  return f / fps;
}

/** 0→1 between a and b (seconds), eased, clamped. */
export function ramp(t: number, a: number, b: number, e: (x: number) => number = easeInOut): number {
  return interpolate(t, [a, b], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: e });
}
/** In at a..a+d, out at b-d..b. */
export function window01(t: number, a: number, b: number, d = 0.5): number {
  return Math.min(ramp(t, a, a + d, ease), 1 - ramp(t, b - d, b, ease));
}
export const lerp = (a: number, b: number, f: number) => a + (b - a) * f;

/** Scene fade from/to the night colour. */
export const SceneFade: React.FC<{ dur: number; inD?: number; outD?: number }> = ({ dur, inD = 0.6, outD = 0.6 }) => {
  const t = useSec();
  const o = Math.max(1 - ramp(t, 0, inD, ease), ramp(t, dur - outD, dur, easeInOut));
  if (o <= 0.001) return null;
  return <AbsoluteFill style={{ background: C.night, opacity: o }} />;
};

/** Typographic label; appears line by line with a short rise. */
export const Caption: React.FC<{
  t: number; from: number; to: number; children: React.ReactNode; x?: number | string; y?: number | string; size?: number;
  weight?: number; color?: string; align?: 'left' | 'center' | 'right'; sub?: React.ReactNode; width?: number; style?: React.CSSProperties;
}> = ({ t, from, to, children, x = 120, y = 120, size = 44, weight = 560, color = C.stone, align = 'left', sub, width, style }) => {
  const o = window01(t, from, to, 0.55);
  if (o <= 0.001) return null;
  const rise = (1 - ramp(t, from, from + 0.7, ease)) * 18;
  return (
    <div style={{
      position: 'absolute', left: x, top: y, width, fontFamily: FONT, color, opacity: o, transform: `translateY(${rise}px)`,
      textAlign: align, textShadow: '0 2px 24px rgba(10,14,15,0.55)', ...style,
    }}>
      <div style={{ fontSize: size, fontWeight: weight, letterSpacing: size > 60 ? '-0.02em' : '-0.01em', lineHeight: 1.12 }}>{children}</div>
      {sub ? <div style={{ fontSize: Math.round(size * 0.5), fontWeight: 420, color: C.ink2, marginTop: 10, lineHeight: 1.3 }}>{sub}</div> : null}
    </div>
  );
};

/** Honesty plate: small text, bottom-left. */
export const Honesty: React.FC<{ t: number; from: number; to: number; lines: string[] }> = ({ t, from, to, lines }) => {
  const o = window01(t, from, to, 0.4);
  if (o <= 0.001) return null;
  return (
    <div style={{ position: 'absolute', left: 56, bottom: 44, fontFamily: FONT, opacity: o, display: 'flex', flexDirection: 'column', gap: 8 }}>
      {lines.map((l) => (
        <div key={l} style={{
          alignSelf: 'flex-start', fontSize: 20, fontWeight: 480, color: C.ink, background: 'rgba(18,25,28,0.78)',
          border: '1px solid rgba(231,228,219,0.18)', borderRadius: 8, padding: '7px 12px', letterSpacing: '0.005em',
        }}>{l}</div>
      ))}
    </div>
  );
};

/** Pill label anchored at a screen point (used for projected 3D markers). */
export const Tag: React.FC<{ x: number; y: number; o: number; children: React.ReactNode; color?: string; dot?: string }> = ({ x, y, o, children, color = C.ink, dot }) => {
  if (o <= 0.001) return null;
  return (
    <div style={{ position: 'absolute', left: x, top: y, transform: `translate(-50%, -100%) translateY(${(1 - o) * 10 - 14}px)`, opacity: o, fontFamily: FONT }}>
      <div style={{
        display: 'flex', alignItems: 'center', gap: 10, whiteSpace: 'nowrap', fontSize: 26, fontWeight: 540, color,
        background: 'rgba(18,25,28,0.82)', border: '1px solid rgba(231,228,219,0.16)', borderRadius: 999, padding: '9px 18px',
        boxShadow: '0 8px 30px rgba(0,0,0,0.35)',
      }}>
        {dot ? <span style={{ width: 10, height: 10, borderRadius: 5, background: dot }} /> : null}
        {children}
      </div>
    </div>
  );
};

/** One screen recording (mp4 / png) or the emulator placeholder, cropped to a 9:20 screen. */
export const RecScreen: React.FC<{ id: RecId; recs: Record<string, RecInfo>; slot: number; rate?: number; startAt?: number }> = ({ id, recs, slot, rate, startAt = 0 }) => {
  const info = recs[id];
  const { fps } = useVideoConfig();
  const f = useCurrentFrame();
  const fill: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top center', display: 'block' };
  if (info && info.kind === 'video') {
    // fit the recording into the slot: speed up at most 1.6x, then hold the last frame
    const avail = Math.max(0.5, info.dur - startAt);
    const r = rate ?? Math.min(1.6, Math.max(1, avail / Math.max(0.5, slot)));
    const endFrame = Math.floor(((avail - 0.15) / r) * fps);
    const v = <OffthreadVideo src={staticFile(info.src)} muted playbackRate={r} trimBefore={Math.round(startAt * fps)} style={fill} />;
    return f >= endFrame ? <Freeze frame={endFrame}>{v}</Freeze> : v;
  }
  const src = info ? info.src : PLACEHOLDER[id];
  return <Img src={staticFile(src)} style={fill} />;
};

/** Generic phone (no brand) in CSS 3D; the screen stays flat-lit so it is always readable. */
export const Phone: React.FC<{
  x: number; y: number; h?: number; rotY?: number; rotX?: number; rotZ?: number; scale?: number; o?: number;
  children: React.ReactNode; airplane?: boolean; glare?: number;
}> = ({ x, y, h = 820, rotY = 0, rotX = 0, rotZ = 0, scale = 1, o = 1, children, glare = 0.5 }) => {
  if (o <= 0.001) return null;
  const w = h * (9 / 20) + 28;
  const H = h + 28;
  return (
    <div style={{ position: 'absolute', left: x, top: y, width: w, height: H, perspective: 2400, opacity: o, transform: `translate(-50%, -50%) scale(${scale})` }}>
      <div style={{ width: '100%', height: '100%', transformStyle: 'preserve-3d', transform: `rotateY(${rotY}deg) rotateX(${rotX}deg) rotateZ(${rotZ}deg)` }}>
        {/* side thickness */}
        <div style={{ position: 'absolute', inset: 0, borderRadius: 64, background: '#0b0e0f', transform: 'translateZ(-14px)', boxShadow: '0 60px 120px rgba(0,0,0,0.55), 0 20px 40px rgba(0,0,0,0.35)' }} />
        <div style={{ position: 'absolute', inset: 0, borderRadius: 64, background: 'linear-gradient(135deg,#3a4143 0%,#1b2022 40%,#2c3234 100%)', transform: 'translateZ(-7px)' }} />
        <div style={{
          position: 'absolute', inset: 0, borderRadius: 64, background: '#050707',
          boxShadow: 'inset 0 0 0 2px rgba(255,255,255,0.10), inset 0 0 0 5px #111516',
        }}>
          <div style={{ position: 'absolute', left: 14, top: 14, right: 14, bottom: 14, borderRadius: 52, overflow: 'hidden', background: '#0e1110' }}>
            {children}
            <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(115deg, rgba(255,255,255,${0.10 * glare}) 0%, rgba(255,255,255,0) 32%, rgba(255,255,255,0) 70%, rgba(255,255,255,${0.04 * glare}) 100%)`, pointerEvents: 'none' }} />
          </div>
        </div>
      </div>
    </div>
  );
};

export const Vignette: React.FC<{ strength?: number }> = ({ strength = 0.55 }) => (
  <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 55%, rgba(8,11,12,${strength}) 100%)`, pointerEvents: 'none' }} />
);

export const Grain: React.FC = () => null;

/** Start children at scene time `t` seconds (relative timeline for videos inside). */
export const At: React.FC<{ t: number; dur?: number; children: React.ReactNode }> = ({ t, dur, children }) => {
  const { fps } = useVideoConfig();
  return (
    <Sequence from={Math.round(t * fps)} durationInFrames={dur ? Math.round(dur * fps) : undefined} layout="none">
      {children}
    </Sequence>
  );
};

/** Screen recording that starts at scene time `t` and fills `slot` seconds; fades in over 0.3 s. */
export const Screen: React.FC<{ id: RecId; recs: Record<string, RecInfo>; from: number; slot: number; now: number; startAt?: number }> = ({ id, recs, from, slot, now, startAt }) => {
  const o = ramp(now, from - 0.05, from + 0.3, ease);
  if (now < from - 0.1 || now > from + slot + 0.6) return null;
  return (
    <AbsoluteFill style={{ opacity: o }}>
      <At t={from}>
        <AbsoluteFill><RecScreen id={id} recs={recs} slot={slot} startAt={startAt} /></AbsoluteFill>
      </At>
    </AbsoluteFill>
  );
};
