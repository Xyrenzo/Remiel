import { Line } from '@react-three/drei';
import React, { useMemo } from 'react';
import { AbsoluteFill, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { Caption, Honesty, Phone, Screen, SceneFade, Tag, Vignette, ease, easeInOut, lerp, ramp, useSec, window01 } from '../ui';
import { useTerrain } from '../three/terrain';
import { CoverageGap, RouteLine, Rig, Sky, Stage, TerrainMesh, atKm, routePoints } from '../three/World';
import { project } from '../three/project';
import route from '../data/route.json';

const LAST = route.lastPointKm;
const tD0 = 0.8 + 18.2; // keep in sync with S6 tD (lead + 18.2) // last point before the long no-coverage stretch (graph flag no_coverage)

const Tracking: React.FC<{ t: number; a: number; vo: number }> = ({ t, a, vo }) => {
  const { width, height } = useVideoConfig();
  const ter = useTerrain('region');
  const pts = useMemo(() => (ter ? routePoints(ter, route, 0.16) : []), [ter]);
  const zone = useMemo(() => (ter ? route.searchZone.map((e) => ({ d: e.d, p: e.c.map(([x, y]) => ter.at(x, y, 0.12)) })) : []), [ter]);
  if (!ter) return null;
  // car dot drives km 150 → 226 between a and vo+9
  const km = lerp(150, 228, ramp(t, a, vo + 9.2, easeInOut));
  const car = atKm(pts, km);
  const lastP = atKm(pts, LAST);
  const focus = car.clone().lerp(lastP, ramp(t, vo + 9.5, vo + 11.0, easeInOut)).add(new THREE.Vector3(lerp(0, 9, ramp(t, vo + 11.5, vo + 13.5, easeInOut)), 0, 0));
  const pos = focus.clone().add(new THREE.Vector3(-26, lerp(46, 58, ramp(t, a, vo + 16)), 44));
  const target = focus.clone().add(new THREE.Vector3(4, -2, -2));
  const fov = 36;
  const zoneK = ramp(t, vo + 13.4, vo + 17.0, easeInOut) * 30; // km of reach shown
  const P = (v: THREE.Vector3) => project(v, pos, target, fov, width, height);
  const lp = P(lastP);
  const cp = P(car);
  const inGap = km > route.gap.fromKm;
  const pulse = 0.5 + 0.5 * Math.sin((t - vo) * 5);
  // signal bars along the route before the gap (visualisation of the coverage model)
  const bars = [156, 166, 176, 186, 194].map((k, i) => ({ p: atKm(pts, k), h: [1.0, 0.8, 0.6, 0.4, 0.22][i] * 2.2 }));
  const barsO = ramp(t, a + 0.3, a + 1.2, ease);
  return (
    <AbsoluteFill>
      <Stage>
        <Rig pos={pos} target={target} fov={fov} />
        <Sky top="#33434c" horizon="#c4b6a2" ground="#c4b6a2" sunDir={[-0.85, 0.2, 0.53]} sunSize={0.0003} />
        <fog attach="fog" args={['#c4b6a2', 60, 200]} />
        <hemisphereLight args={['#f0e4d2', '#26231f', 0.65]} />
        <directionalLight position={[-120, 70, 70]} intensity={2.1} color="#fff0dc" />
        <TerrainMesh t={ter} tint="#e9e1d5" dim={0.92} skirt="#a88d6c" />
        <CoverageGap pts={pts} opacity={ramp(t, a + 1.0, a + 2.0)} width={34} />
        <RouteLine pts={pts.filter((p) => p.km <= LAST + 0.5)} progressKm={300} width={4.5} color={C.sand} dashUnpaved={false} />
        <RouteLine pts={pts.filter((p) => p.km >= LAST - 0.5)} progressKm={300} width={4.5} color={C.sand} opacity={0.75} dashUnpaved />
        {bars.map((b, i) => (
          <mesh key={i} position={[b.p.x, b.p.y + (b.h * 3.2 * barsO) / 2, b.p.z]}>
            <boxGeometry args={[0.5, Math.max(0.01, b.h * 3.2 * barsO), 0.5]} />
            <meshStandardMaterial color={C.tealLight} emissive={C.tealLight} emissiveIntensity={0.35} transparent opacity={0.9} />
          </mesh>
        ))}
        {zoneK > 0.2 ? (
          <Line segments points={zone.filter((e) => e.d <= zoneK).flatMap((e) => e.p.slice(1).flatMap((p, j) => [e.p[j], p]))} color="#8fe3cf" lineWidth={3.5} transparent opacity={0.95} depthTest={false} renderOrder={6} />
        ) : null}
        <mesh position={car}>
          <sphereGeometry args={[0.55, 24, 24]} />
          <meshBasicMaterial color={inGap ? '#d9dee0' : C.stone} transparent opacity={inGap ? 0.55 : 1} depthTest={false} />
        </mesh>
      </Stage>
      {/* last point pulse */}
      {t > vo + 6.6 ? (
        <div style={{ position: 'absolute', left: lp.x, top: lp.y, transform: 'translate(-50%,-50%)' }}>
          <div style={{ width: 22, height: 22, borderRadius: 11, background: C.sand }} />
          <div style={{ position: 'absolute', left: 11 - 30 - pulse * 18, top: 11 - 30 - pulse * 18, width: 60 + pulse * 36, height: 60 + pulse * 36, borderRadius: 999, border: `2px solid ${C.sand}`, opacity: 1 - pulse }} />
        </div>
      ) : null}
      <Tag x={lp.x} y={lp.y - 22} o={window01(t, vo + 6.9, tD0, 0.5)} dot={C.sand}>Последняя точка</Tag>
      <Tag x={cp.x} y={cp.y - 26} o={window01(t, vo + 3.6, vo + 6.8, 0.4)}>Точки отправляются</Tag>
      <Tag x={lp.x + 250} y={lp.y + 110} o={window01(t, vo + 14.6, tD0, 0.5)} color={C.tealLight}>Зона поиска · визуализация</Tag>
    </AbsoluteFill>
  );
};

const Clock: React.FC<{ t: number; a: number }> = ({ t, a }) => {
  const o = window01(t, a, a + 3.6, 0.45);
  if (o <= 0.001) return null;
  const k = ramp(t, a + 0.3, a + 2.8, easeInOut);
  const r = 46, L = 2 * Math.PI * r;
  return (
    <div style={{ position: 'absolute', right: 96, top: 90, opacity: o, display: 'flex', alignItems: 'center', gap: 22, fontFamily: FONT, background: 'rgba(18,25,28,0.85)', border: '1px solid rgba(231,228,219,0.15)', borderRadius: 24, padding: '20px 28px' }}>
      <svg width={110} height={110} viewBox="0 0 110 110">
        <circle cx={55} cy={55} r={r} fill="none" stroke="rgba(231,228,219,0.15)" strokeWidth={7} />
        <circle cx={55} cy={55} r={r} fill="none" stroke={C.warn} strokeWidth={7} strokeDasharray={`${L * k} ${L}`} transform="rotate(-90 55 55)" strokeLinecap="round" />
        <line x1={55} y1={55} x2={55 + 30 * Math.sin(k * Math.PI * 2)} y2={55 - 30 * Math.cos(k * Math.PI * 2)} stroke={C.stone} strokeWidth={4} strokeLinecap="round" />
      </svg>
      <div>
        <div style={{ fontSize: 34, fontWeight: 600, color: C.stone }}>Контрольное время</div>
        <div style={{ fontSize: 28, fontWeight: 460, color: C.ink2, marginTop: 4 }}>+ 60 мин отсрочки → тревога</div>
      </div>
    </div>
  );
};

const ServerTile: React.FC<{ t: number; a: number; b: number }> = ({ t, a, b }) => {
  const o = window01(t, a, b, 0.6);
  if (o <= 0.001) return null;
  const rows = ['Тревога', 'Маршрут', 'Последняя точка', 'Зона поиска'];
  return (
    <div style={{ position: 'absolute', left: 90, top: 90, transform: `perspective(1600px) rotateY(${lerp(14, 8, ramp(t, a, b))}deg) translateY(${(1 - o) * 30}px)`, opacity: o, fontFamily: FONT, width: 620, background: 'rgba(23,27,26,0.96)', border: '1px solid rgba(231,228,219,0.16)', borderRadius: 28, padding: '34px 40px', boxShadow: '0 40px 120px rgba(0,0,0,0.6)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, fontSize: 30, fontWeight: 600, color: C.stone }}>
        <div style={{ width: 14, height: 14, borderRadius: 7, background: C.danger }} />Сервер контроля · тестовый
      </div>
      <div style={{ height: 1, background: 'rgba(231,228,219,0.12)', margin: '24px 0' }} />
      {rows.map((r, i) => {
        const ro = ramp(t, a + 0.2 + [0, 1.4, 2.4, 3.4][i], a + 0.6 + [0, 1.4, 2.4, 3.4][i], ease);
        return (
          <div key={r} style={{ display: 'flex', alignItems: 'center', gap: 18, fontSize: 32, fontWeight: i === 0 ? 600 : 480, color: i === 0 ? C.danger : C.ink, opacity: ro, padding: '10px 0', transform: `translateX(${(1 - ro) * 16}px)` }}>
            <svg width={26} height={26} viewBox="0 0 24 24" fill="none" stroke={i === 0 ? C.danger : C.tealLight} strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round"><path d="M5 12l5 5L20 7" /></svg>
            {r}
          </div>
        );
      })}
    </div>
  );
};

export const S6: React.FC<SceneProps> = ({ s, recs }) => {
  const t = useSec();
  const vo = s.lead;
  const tB = vo + 3.3, tC = vo + 12.4, tD = vo + 18.2;
  const phoneAO = 1 - ramp(t, tB - 0.4, tB + 0.2);
  const mapO = window01(t, tB - 0.4, tD + 0.2, 0.6);
  const dO = ramp(t, tD - 0.2, tD + 0.5, ease);
  return (
    <AbsoluteFill style={{ background: C.night }}>
      {mapO > 0.001 ? (
        <AbsoluteFill style={{ opacity: mapO }}>
          <Tracking t={t} a={tB} vo={vo} />
          <Vignette strength={0.5} />
          <Clock t={t} a={vo + 8.8} />
          <ServerTile t={t} a={tC} b={tD + 0.2} />
          <Honesty t={t} from={tB + 0.6} to={tC} lines={['Покрытие связи — модель, визуализация']} />
          <Honesty t={t} from={tC + 0.3} to={tD} lines={['Сервер контроля: тестовый, уведомления — в симулятор']} />
        </AbsoluteFill>
      ) : null}
      {phoneAO > 0.001 ? (
        <AbsoluteFill style={{ opacity: phoneAO, background: `radial-gradient(ellipse at 40% 50%, #1d2729 0%, ${C.night} 65%)` }}>
          <Phone x={700} y={540} h={880} rotY={lerp(14, 8, ramp(t, 0, tB))} rotX={3}>
            <Screen id="REC-10" recs={recs} from={0} slot={tB} now={t} />
          </Phone>
          <Caption t={t} from={0.5} to={tB} x={1120} y={420} size={60} weight={600} sub="Регистрация на сервере контроля">Контрольное время</Caption>
        </AbsoluteFill>
      ) : null}
      {dO > 0.001 ? (
        <AbsoluteFill style={{ opacity: dO, background: `radial-gradient(ellipse at 40% 50%, #1d2729 0%, ${C.night} 65%)` }}>
          <Phone x={700} y={540} h={880} rotY={lerp(-12, -6, ramp(t, tD, s.dur))} rotX={3}>
            <Screen id="REC-11" recs={recs} from={tD - 0.2} slot={s.dur - tD} now={t} />
          </Phone>
          <Caption t={t} from={tD + 0.4} to={s.dur} x={1120} y={380} size={60} weight={600} sub="До 160 символов, с координатами">SOS готов заранее</Caption>
          <Honesty t={t} from={tD + 0.8} to={s.dur} lines={['SOS отправляется вручную, когда появится связь', '112 не набирается автоматически']} />
        </AbsoluteFill>
      ) : null}
      <SceneFade dur={s.dur} inD={0.6} outD={0.7} />
    </AbsoluteFill>
  );
};
