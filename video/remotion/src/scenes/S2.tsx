import React from 'react';
import { AbsoluteFill, useVideoConfig } from 'remotion';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { Phone, Screen, SceneFade, ease, easeInOut, lerp, ramp, useSec } from '../ui';
import { Logo3D, MarkSvg } from '../three/Logo3D';
import { Rig, Stage } from '../three/World';

export const S2: React.FC<SceneProps> = ({ s, recs }) => {
  const t = useSec();
  const vo = s.lead;
  const { width } = useVideoConfig();
  const k = [0, 1, 2, 3, 4, 5].map((i) => ramp(t, 0.3 + i * 0.28, 2.1 + i * 0.28, (x) => x));
  const colour = ramp(t, 2.4, 3.8);
  const out = ramp(t, vo + 5.0, vo + 6.2, easeInOut); // logo leaves, phone arrives
  const dolly = lerp(7.2, 6.85, ramp(t, 0, vo + 5));
  const titleO = Math.min(ramp(t, 3.3, 4.2, ease), 1 - ramp(t, vo + 4.6, vo + 5.4));
  const subO = Math.min(ramp(t, vo + 1.2, vo + 2.0, ease), 1 - ramp(t, vo + 4.6, vo + 5.4));
  // phone
  const ph = ramp(t, vo + 5.0, vo + 6.6, ease);
  const zoom = ramp(t, s.dur - 1.1, s.dur, easeInOut);
  const phoneY = lerp(1500, 540, ph);
  const rotY = lerp(-22, 0, ramp(t, vo + 5.2, s.dur - 1.0, easeInOut)) ;
  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 42%, #1c2629 0%, ${C.night} 62%)` }}>
      {out < 1 ? (
        <AbsoluteFill style={{ opacity: 1 - out }}>
          <Stage>
            <Rig pos={[0, 0.15, dolly]} target={[0, 0.25, 0]} fov={30} />
            <ambientLight intensity={0.35} />
            <directionalLight position={[3, 4, 6]} intensity={2.2} color="#fff3e2" />
            <directionalLight position={[-5, -1, -3]} intensity={1.2} color="#74cdb9" />
            <Logo3D k={k} colour={colour} position={[0, lerp(0.85, 2.4, out), 0]} scale={lerp(1, 0.4, out)} rotY={lerp(-0.25, 0.05, ramp(t, 0, 4.5, ease))} />
          </Stage>
        </AbsoluteFill>
      ) : null}
      <div style={{ position: 'absolute', left: 0, width, top: 800, textAlign: 'center', fontFamily: FONT, color: C.stone, opacity: titleO }}>
        <div style={{ fontSize: 96, fontWeight: 620, letterSpacing: '0.14em', transform: `translateY(${(1 - ramp(t, 3.3, 4.3, ease)) * 16}px)` }}>REMIEL</div>
        <div style={{ fontSize: 34, fontWeight: 430, color: C.ink2, marginTop: 14, opacity: subO / Math.max(0.001, titleO) }}>Офлайн-помощник для поездок по Мангистау</div>
      </div>
      <Phone x={960} y={phoneY} h={820} rotY={rotY} rotX={lerp(8, 2, ph)} scale={lerp(1, 3.1, zoom)} o={ph > 0 ? 1 : 0}>
        <AbsoluteFill style={{ background: C.night, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <MarkSvg size={150} bg={null} />
        </AbsoluteFill>
        <Screen id="REC-01" recs={recs} from={vo + 6.8} slot={s.dur - vo - 6.8} now={t} />
      </Phone>
      <SceneFade dur={s.dur} inD={0.5} outD={0.3} />
    </AbsoluteFill>
  );
};
