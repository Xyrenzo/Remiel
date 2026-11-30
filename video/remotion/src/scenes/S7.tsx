import React from 'react';
import { AbsoluteFill } from 'remotion';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { SceneFade, ease, easeInOut, lerp, ramp, useSec } from '../ui';
import route from '../data/route.json';

// TZ §4.5 risk factor codes (12)
const FACTORS = ['fuel_gap', 'no_coverage_long', 'sor_wet', 'after_sunset', 'heat_water', 'single_vehicle_offroad', 'vehicle_mismatch', 'long_drive', 'wind_dust', 'cliff_camp', 'permit_required', 'sacred_site_rules'];

const routePath = (() => {
  const p = route.points;
  const xs = p.map((q) => q[0]), ys = p.map((q) => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const W = 400, H = 150;
  return p.map((q, i) => `${i ? 'L' : 'M'}${(((q[0] - x0) / (x1 - x0)) * W).toFixed(1)} ${((1 - (q[1] - y0) / (y1 - y0)) * H).toFixed(1)}`).join(' ');
})();

const Card: React.FC<{ x: number; o: number; title: string; children: React.ReactNode; z?: number }> = ({ x, o, title, children, z = 0 }) => (
  <div style={{
    position: 'absolute', left: x, top: 200, width: 500, height: 640, opacity: o, transform: `translateY(${(1 - o) * 40}px) translateZ(${z}px)`,
    background: 'linear-gradient(180deg, rgba(31,36,34,0.95), rgba(23,27,26,0.95))', border: '1px solid rgba(231,228,219,0.13)', borderRadius: 30,
    padding: '40px 40px', fontFamily: FONT, color: C.stone, boxShadow: '0 30px 80px rgba(0,0,0,0.45)', display: 'flex', flexDirection: 'column',
  }}>
    <div style={{ fontSize: 40, fontWeight: 600, lineHeight: 1.15, letterSpacing: '-0.01em' }}>{title}</div>
    <div style={{ flex: 1, marginTop: 28, display: 'flex', flexDirection: 'column', justifyContent: 'flex-end' }}>{children}</div>
  </div>
);

export const S7: React.FC<SceneProps> = ({ s }) => {
  const t = useSec();
  const vo = s.lead;
  const at = [vo + 0.1, vo + 3.6, vo + 5.6, vo + 6.9, vo + 11.4];
  const op = (i: number) => ramp(t, at[i], at[i] + 0.7, ease);
  const shift = lerp(0, 1240, ramp(t, vo + 2.2, s.dur - 1.6, easeInOut));
  const step = 540;
  const draw2 = ramp(t, at[0] + 0.9, at[0] + 2.6, easeInOut);
  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 40%, #182124 0%, ${C.night} 70%)` }}>
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0, opacity: 0.25 }}>
        {Array.from({ length: 9 }).map((_, i) => <line key={i} x1={0} x2={1920} y1={140 + i * 100} y2={140 + i * 100} stroke="rgba(231,228,219,0.06)" />)}
      </svg>
      <div style={{ position: 'absolute', inset: 0, perspective: 2000 }}>
        <div style={{ position: 'absolute', inset: 0, transformStyle: 'preserve-3d', transform: `translateX(${-shift}px) rotateY(-4deg)` }}>
          <Card x={140} o={op(0)} title="Детерминированный маршрут">
            <svg width={420} height={170} viewBox="-10 -10 420 170">
              <path d={routePath} fill="none" stroke={C.sand} strokeWidth={6} strokeLinejoin="round" strokeLinecap="round" opacity={0.95} />
              <path d={routePath} fill="none" stroke={C.night} strokeWidth={2} strokeLinejoin="round" pathLength={1} strokeDasharray={`${draw2} 1`} />
            </svg>
            <div style={{ fontSize: 26, color: C.ink2, marginTop: 22, lineHeight: 1.35 }}>Повторный запуск — тот же результат, побайтно</div>
          </Card>
          <Card x={140 + step} o={op(1)} title="12 факторов риска">
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              {FACTORS.map((f, i) => (
                <div key={f} style={{ fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 17, color: C.ink, background: 'rgba(231,228,219,0.06)', borderRadius: 8, padding: '8px 10px', opacity: ramp(t, at[1] + 0.2 + i * 0.06, at[1] + 0.5 + i * 0.06), whiteSpace: 'nowrap', overflow: 'hidden' }}>{f}</div>
              ))}
            </div>
          </Card>
          <Card x={140 + step * 2} o={op(2)} title="Три языка">
            <div style={{ fontSize: 72, fontWeight: 600, letterSpacing: '-0.02em', whiteSpace: 'nowrap' }}>kk · ru · en</div>
            <div style={{ fontSize: 26, color: C.ink2, marginTop: 18 }}>Интерфейс и ответы</div>
          </Card>
          <Card x={140 + step * 3} o={op(3)} title="Без сети">
            <div style={{ fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: 24, color: C.tealLight, background: 'rgba(116,205,185,0.08)', border: '1px solid rgba(116,205,185,0.25)', borderRadius: 12, padding: '18px 20px', lineHeight: 1.5 }}>
              docker run<br />--network none
            </div>
            <div style={{ fontSize: 26, color: C.ink2, marginTop: 22, lineHeight: 1.35 }}>Вывод совпадает с запуском на хосте</div>
          </Card>
          <Card x={140 + step * 4} o={op(4)} title="Проверено">
            {[
              ['42 / 42', 'приёмочных примера'],
              ['≈ 1–2 с', 'на поездку (лимит ТЗ — 5 с)'],
              ['0', 'неверных ответов помощника на отложенном наборе из 63 вопросов (41 полный ответ)'],
            ].map(([n, l], i) => (
              <div key={n} style={{ opacity: ramp(t, at[4] + 0.3 + i * 0.4, at[4] + 0.8 + i * 0.4, ease), marginTop: i ? 22 : 0 }}>
                <div style={{ fontSize: 54, fontWeight: 620, letterSpacing: '-0.02em' }}>{n}</div>
                <div style={{ fontSize: 21, color: C.ink2, lineHeight: 1.3 }}>{l}</div>
              </div>
            ))}
            <div style={{ fontSize: 17, color: C.ink3, marginTop: 20 }}>Замеры команды, 30.11.2026</div>
          </Card>
        </div>
      </div>
      <SceneFade dur={s.dur} inD={0.7} outD={0.8} />
    </AbsoluteFill>
  );
};
