import React, { useMemo } from 'react';
import { AbsoluteFill, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import type { SceneProps } from '../Main';
import { C } from '../theme';
import { Caption, Honesty, SceneFade, Tag, Vignette, ease, easeInOut, lerp, ramp, useSec, window01 } from '../ui';
import { useTerrain } from '../three/terrain';
import { CoverageGap, RegionBackdrop, RouteLine, Rig, Sky, Stage, TerrainMesh, atKm, routePoints } from '../three/World';
import { project } from '../three/project';
import beket from '../data/route-beket.json';

const DAWN = { top: '#2c3a43', horizon: '#d8bfa4', haze: '#c9b49e', sun: [0.95, 0.07, 0.3] as [number, number, number] };

/** 0–7.5 s: low pass over the Bozzhyra escarpments at dawn (detail DEM + z13 imagery). */
const LowPass: React.FC<{ t: number }> = ({ t }) => {
  const { width, height } = useVideoConfig();
  const ter = useTerrain('bozzhyra');
  const reg = useTerrain('region');
  if (!ter) return null;
  const k = ramp(t, 0, 8.2, (x) => x);
  const a = ter.at(54.045, 43.36, 0);
  const b = ter.at(54.13, 43.395, 0);
  const pos = a.clone().lerp(b, k);
  pos.y = 1.75 - 0.2 * k;
  const target = pos.clone().add(new THREE.Vector3(6, -1.35, -2.6));
  return (
    <Stage>
      <Rig pos={pos} target={target} fov={44} />
      <Sky top={DAWN.top} horizon={DAWN.haze} ground={DAWN.haze} sunDir={DAWN.sun} sunSize={0.0009} />
      <fog attach="fog" args={[DAWN.haze, 6, 36]} />
      <hemisphereLight args={['#f2dcc0', '#2a2622', 0.55]} />
      <directionalLight position={[DAWN.sun[0] * 50, DAWN.sun[1] * 50 + 3, DAWN.sun[2] * 50]} intensity={2.4} color="#ffd2a1" />
      <TerrainMesh t={ter} tint="#efe6da" />
      <RegionBackdrop detail={ter} region={reg} />
    </Stage>
  );
};

/** 7–end: rise to the whole region, route Aktau → Beket-Ata drawn from the REMIEL road graph. */
const Region: React.FC<{ t: number; vo: number }> = ({ t, vo }) => {
  const { width, height } = useVideoConfig();
  const ter = useTerrain('region');
  const pts = useMemo(() => (ter ? routePoints(ter, beket, 0.18) : []), [ter]);
  if (!ter) return null;
  const aktau = ter.at(51.168, 43.635, 0);
  const goal = ter.at(54.07, 43.597, 0);
  const mid = aktau.clone().lerp(goal, 0.5);
  const up = ramp(t, 6.8, 14.5, easeInOut);
  const tilt = ramp(t, 14, 19, easeInOut);
  const dive = ramp(t, vo + 15.6, vo + 18.4, easeInOut);
  // rise from low over the east to an oblique view of the region, then lean toward the route
  const p0 = new THREE.Vector3(goal.x - 14, 4, goal.z + 20);
  const p1 = new THREE.Vector3(mid.x + 10, 150, mid.z + 175);
  const p2 = new THREE.Vector3(mid.x - 8, 118, mid.z + 132);
  let pos = p0.clone().lerp(p1, up).lerp(p2, tilt);
  let target = new THREE.Vector3(goal.x + 12, 0, goal.z - 6).lerp(new THREE.Vector3(mid.x, 0, mid.z - 8), up);
  // dive toward Aktau
  pos = pos.lerp(new THREE.Vector3(aktau.x + 8, 9, aktau.z + 14), dive);
  target = target.lerp(aktau, dive);
  const fov = 38;
  // route animation (voice: «До Бекет-Аты…» at ~4.2 s of vo_01)
  const total = beket.distance_km;
  const prog = ramp(t, vo + 4.0, vo + 9.8, easeInOut) * total;
  const dashed = t > vo + 11.2;
  const gapO = ramp(t, vo + 9.3, vo + 10.4, ease);
  const lastFuel = beket.lastFuelKm;
  const P = (v: THREE.Vector3) => project(v, pos, target, fov, width, height);
  const fuelPt = P(atKm(pts, (lastFuel + total) / 2 - 10));
  const midPt = P(atKm(pts, total * 0.42));
  const gapPt = P(atKm(pts, (beket.gap.fromKm + beket.gap.toKm) / 2 + 6));
  const aP = P(aktau);
  const gP = P(goal);
  const labelO = 1 - dive;
  return (
    <AbsoluteFill>
      <Stage>
        <Rig pos={pos} target={target} fov={fov} />
        <Sky top={DAWN.top} horizon={DAWN.haze} ground={DAWN.haze} sunDir={DAWN.sun} sunSize={0.0007} />
        <fog attach="fog" args={[DAWN.haze, 70, 260]} />
        <hemisphereLight args={['#f2dcc0', '#2a2622', 0.6]} />
        <directionalLight position={[300, 40, 90]} intensity={2.2} color="#ffd7aa" />
        <TerrainMesh t={ter} tint="#efe6da" skirt="#a88d6c" />
        <CoverageGap pts={pts} opacity={gapO * labelO} width={30} />
        <RouteLine pts={pts} progressKm={prog} width={4.5} dashUnpaved={dashed} opacity={labelO} />
      </Stage>
      <Tag x={aP.x} y={aP.y} o={window01(t, vo + 3.6, vo + 15.8, 0.5)} dot={C.stone}>Актау</Tag>
      <Tag x={gP.x} y={gP.y} o={window01(t, vo + 8.6, vo + 15.8, 0.5)} dot={C.sand}>Бекет-Ата</Tag>
      <Tag x={midPt.x} y={midPt.y + 70} o={window01(t, vo + 5.2, vo + 15.6, 0.5)}>≈ 300 км · по данным ТЗ</Tag>
      <Tag x={fuelPt.x} y={fuelPt.y - 40} o={window01(t, vo + 7.8, vo + 15.6, 0.5)}>Нет АЗС · последние ≈ 110 км</Tag>
      <Tag x={gapPt.x} y={gapPt.y + 110} o={window01(t, vo + 9.6, vo + 15.6, 0.5)} color={C.ink2}>Нет связи</Tag>
      <Tag x={midPt.x - 120} y={midPt.y + 160} o={window01(t, vo + 11.4, vo + 15.6, 0.5)} color={C.ink2}>Асфальт → грунтовка</Tag>
      <Honesty t={t} from={vo + 9.6} to={vo + 15.6} lines={['Зоны связи и тип покрытия — модель по данным OSM, визуализация']} />
    </AbsoluteFill>
  );
};

export const S1: React.FC<SceneProps> = ({ s }) => {
  const t = useSec();
  const vo = s.lead;
  const lowO = 1 - ramp(t, 6.6, 8.0, easeInOut);
  return (
    <AbsoluteFill style={{ background: C.night }}>
      {t > 6.4 ? <Region t={t} vo={vo} /> : null}
      {lowO > 0.001 ? <AbsoluteFill style={{ opacity: lowO }}><LowPass t={t} /></AbsoluteFill> : null}
      <Vignette strength={0.45} />
      <Caption t={t} from={1.0} to={6.6} x={0} y={430} width={1920} align="center" size={124} weight={600}
        style={{ transform: `translateY(${lerp(0, -10, ramp(t, 1, 6.6))}px)` }}>
        Мангистау
      </Caption>
      <SceneFade dur={s.dur} inD={1.2} outD={0.7} />
    </AbsoluteFill>
  );
};
