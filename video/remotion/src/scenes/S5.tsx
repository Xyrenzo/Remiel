import React from 'react';
import { AbsoluteFill } from 'remotion';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { Caption, Phone, Screen, SceneFade, Vignette, ease, easeInOut, lerp, ramp, useSec } from '../ui';
import { CarScene } from './S4';

// Real place names from data/kb/places.jsonl (key places of the offline knowledge base).
const CARDS: { n: string; x: number; y: number; z: number; kind?: 'fuel' | 'q2' }[] = [
  { n: 'Бозжыра', x: 360, y: -250, z: 60, kind: 'q2' },
  { n: 'Бекет-Ата', x: -420, y: -170, z: -40 },
  { n: 'Шеркала', x: 430, y: 40, z: -120 },
  { n: 'Торыш (долина шаров)', x: -470, y: 110, z: 40 },
  { n: 'Шакпак-Ата', x: 380, y: 270, z: 20 },
  { n: 'АЗС · OpenStreetMap', x: -380, y: -380, z: 90, kind: 'fuel' },
  { n: 'Тузбаир', x: -330, y: 330, z: -80 },
  { n: 'Караман-Ата', x: 520, y: -430, z: -160 },
  { n: 'Жыгылган', x: -560, y: 400, z: -200 },
  { n: 'Айракты (Долина замков)', x: -640, y: -10, z: -60 },
];

const Plane: React.FC<{ size?: number; color?: string }> = ({ size = 28, color = C.stone }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <path d="M17.8 19.2 16 11l3.5-3.5C21 6 21.5 4 21 3c-1-.5-3 0-4.5 1.5L13 8 4.8 6.2c-.5-.1-.9.1-1.1.5l-.3.5c-.2.5-.1 1 .3 1.3L9 12l-2 3H4l-1 1 3 2 2 3 1-1v-3l3-2 3.5 5.3c.3.4.8.5 1.3.3l.5-.2c.4-.3.6-.7.5-1.2z" />
  </svg>
);

export const S5: React.FC<SceneProps> = ({ s, recs }) => {
  const t = useSec();
  const vo = s.lead;
  const tB = vo + 3.0;
  const aO = 1 - ramp(t, tB - 0.5, tB + 0.2);
  const q1 = vo + 4.1, q2 = vo + 5.8, src = vo + 8.4, none = vo + 13.0;
  const cardsIn = ramp(t, tB, tB + 1.4, ease);
  const cardsOut = ramp(t, none + 0.3, none + 1.6, easeInOut);
  const spin = lerp(-8, 8, ramp(t, tB, s.dur, (x) => x));
  return (
    <AbsoluteFill style={{ background: C.night }}>
      {aO > 0.001 ? (
        <AbsoluteFill style={{ opacity: aO }}>
          <CarScene orbit={0.55 + 0.25 * ramp(t, 0, tB)} height={5.5} dist={17} drive={ramp(t, 0, tB + 0.5, (x) => x)} lights={0.6} />
          <Vignette strength={0.5} />
        </AbsoluteFill>
      ) : null}
      {aO < 1 ? (
        <AbsoluteFill style={{ opacity: 1 - aO, background: `radial-gradient(ellipse at 50% 50%, #1c2629 0%, ${C.night} 66%)` }}>
          {/* knowledge base cloud */}
          <div style={{ position: 'absolute', left: 960, top: 540, perspective: 1600, transformStyle: 'preserve-3d' }}>
            <div style={{ transformStyle: 'preserve-3d', transform: `rotateY(${spin}deg)` }}>
              {CARDS.map((c, i) => {
                const hl1 = c.kind === 'fuel' ? ramp(t, q1 + 0.3, q1 + 0.8, ease) * (1 - ramp(t, q2, q2 + 0.4)) : 0;
                const hl2 = c.kind === 'q2' ? ramp(t, q2 + 0.4, q2 + 0.9, ease) * (1 - cardsOut) : 0;
                const hl = Math.max(hl1, hl2);
                const dimOthers = Math.max(ramp(t, q1 + 0.3, q1 + 0.8) * (1 - ramp(t, none, none + 0.5)), 0) * (1 - hl);
                const appear = ramp(t, tB + i * 0.08, tB + 0.9 + i * 0.08, ease);
                const o = appear * (1 - cardsOut) * (1 - 0.55 * dimOthers);
                const r = 1 + (1 - appear) * 0.4;
                return (
                  <div key={c.n} style={{
                    position: 'absolute', left: c.x * r, top: c.y * 0.8 * r, transform: `translate(-50%, -50%) translateZ(${c.z + hl * 80}px)`, opacity: o,
                    fontFamily: FONT, fontSize: 26, fontWeight: 520, color: hl > 0.5 ? C.accentInk : C.ink, whiteSpace: 'nowrap',
                    background: hl > 0.01 ? `rgba(240,181,68,${0.15 + hl * 0.85})` : 'rgba(23,27,26,0.92)', border: `1px solid ${hl > 0.01 ? C.sand : 'rgba(231,228,219,0.16)'}`,
                    borderRadius: 14, padding: '14px 20px', boxShadow: '0 12px 30px rgba(0,0,0,0.35)',
                  }}>
                    <div style={{ fontSize: 15, fontWeight: 500, opacity: 0.7, marginBottom: 4, letterSpacing: '0.02em' }}>{c.kind === 'fuel' ? 'POI' : 'Место'} · kb:place</div>
                    {c.n}
                  </div>
                );
              })}
            </div>
          </div>
          <Phone x={960} y={540} h={800} rotY={spin * 0.6} rotX={4} scale={lerp(0.9, 1, cardsIn)}>
            <Screen id="REC-07" recs={recs} from={tB} slot={q2 - tB + 0.6} now={t} />
            <Screen id="REC-08" recs={recs} from={q2 + 0.6} slot={none - q2 - 0.6} now={t} />
            <Screen id="REC-09" recs={recs} from={none} slot={s.dur - none} now={t} />
          </Phone>
          {/* query chips */}
          <Caption t={t} from={q1} to={q2 + 0.2} x={1290} y={70} size={34} weight={540} color={C.stone}>«Где ближайшая заправка?»</Caption>
          <Caption t={t} from={q2 + 0.2} to={none - 0.2} x={1290} y={70} size={34} weight={540} color={C.stone}>«Сколько стоит вход в Бозжыру?»</Caption>
          <Caption t={t} from={none} to={s.dur} x={1290} y={70} size={34} weight={540} color={C.stone}>«Нужен ли пропуск на Устюрт?»</Caption>
          <Caption t={t} from={src} to={none} x={1290} y={880} size={52} weight={600} sub="Ответ из офлайн-базы со ссылкой на запись">С источником</Caption>
          <Caption t={t} from={none + 0.6} to={s.dur} x={1290} y={880} size={52} weight={600} sub="«Нет подтверждённых данных…»">Нет данных — нет выдумки</Caption>
        </AbsoluteFill>
      ) : null}
      <Caption t={t} from={0.8} to={vo + 3.8} x={120} y={110} size={54} weight={600}>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 16 }}><Plane size={44} /> Без интернета</span>
      </Caption>
      <SceneFade dur={s.dur} inD={0.6} outD={0.6} />
    </AbsoluteFill>
  );
};
