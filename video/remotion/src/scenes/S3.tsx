import React, { useMemo } from 'react';
import { AbsoluteFill, useVideoConfig } from 'remotion';
import * as THREE from 'three';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { Caption, Phone, Screen, SceneFade, Tag, Vignette, ease, easeInOut, lerp, ramp, useSec, window01 } from '../ui';
import { useTerrain } from '../three/terrain';
import { RouteLine, Rig, Sky, Stage, TerrainMesh, atKm, routePoints } from '../three/World';
import { project } from '../three/project';
import route from '../data/route.json';

const fmtKm = (v: number) => v.toFixed(1).replace('.', ',');

/** Follow-cam along the real route (graph edges), drawing it ahead of the camera. */
const RouteFlight: React.FC<{ t: number; a: number; b: number }> = ({ t, a, b }) => {
  const { width, height } = useVideoConfig();
  const ter = useTerrain('region');
  const pts = useMemo(() => (ter ? routePoints(ter, route, 0.16) : []), [ter]);
  if (!ter) return null;
  const k = ramp(t, a, b, (x) => x);
  const km = lerp(8, 205, ramp(t, a, b, easeInOut));
  const prog = Math.min(route.distance_km, km + 70 + 60 * k);
  const here = atKm(pts, km);
  const ahead = atKm(pts, km + 24);
  const dir = ahead.clone().sub(here).setY(0).normalize();
  const side = new THREE.Vector3(-dir.z, 0, dir.x);
  const pos = here.clone().addScaledVector(dir, -16).addScaledVector(side, 6).setY(here.y + 9 - 2 * k);
  const target = ahead.clone().setY(ahead.y - 0.5);
  const fov = 46;
  const goal = project(atKm(pts, route.distance_km), pos, target, fov, width, height);
  return (
    <AbsoluteFill>
      <Stage exposure={1.05}>
        <Rig pos={pos} target={target} fov={fov} />
        <Sky top="#4f6470" horizon="#d9cbb6" ground="#d9cbb6" sunDir={[-0.85, 0.25, 0.53]} sunSize={0.0004} />
        <fog attach="fog" args={['#d9cbb6', 30, 140]} />
        <hemisphereLight args={['#f4ead8', '#2a2622', 0.7]} />
        <directionalLight position={[-120, 60, 70]} intensity={2.3} color="#fff0d8" />
        <TerrainMesh t={ter} tint="#f1eadf" skirt="#a88d6c" />
        <RouteLine pts={pts} progressKm={prog} width={5} />
      </Stage>
      <Tag x={goal.x} y={goal.y} o={goal.visible && prog > route.distance_km - 1 ? 1 : 0} dot={C.sand}>Бозжыра</Tag>
    </AbsoluteFill>
  );
};

/** Sunset panel: sun goes down over the destination, the arrival mark sits in the night. */
const SunsetPanel: React.FC<{ t: number; a: number }> = ({ t, a }) => {
  const { width, height } = useVideoConfig();
  const ter = useTerrain('region');
  const pts = useMemo(() => (ter ? routePoints(ter, route, 0.16) : []), [ter]);
  if (!ter) return null;
  const set = ramp(t, a, a + 4.5, easeInOut);
  const goalV = atKm(pts, route.distance_km);
  const pos = goalV.clone().add(new THREE.Vector3(22, 26, 30));
  const target = goalV.clone().add(new THREE.Vector3(0, -3, 0));
  const elev = lerp(0.12, -0.05, set);
  const sun: [number, number, number] = [-0.85, elev, 0.53];
  const top = new THREE.Color('#5b7380').lerp(new THREE.Color('#0f1a22'), set);
  const hor = new THREE.Color('#e9c08f').lerp(new THREE.Color('#3b3a44'), set);
  const g = project(goalV, pos, target, 40, width, height);
  return (
    <AbsoluteFill>
      <Stage>
        <Rig pos={pos} target={target} fov={40} />
        <Sky top={`#${top.getHexString()}`} horizon={`#${hor.getHexString()}`} ground={`#${hor.getHexString()}`} sunDir={sun} sunColor="#ffb36b" sunSize={0.0012} stars={set * 0.8} />
        <fog attach="fog" args={[`#${hor.getHexString()}`, 40, 160]} />
        <hemisphereLight args={['#f4e2c8', '#1a1c22', lerp(0.6, 0.18, set)]} />
        <directionalLight position={[sun[0] * 200, Math.max(2, sun[1] * 200), sun[2] * 200]} intensity={lerp(2.4, 0.15, set)} color="#ffb980" />
        <TerrainMesh t={ter} tint="#efe4d6" dim={lerp(1, 0.42, set)} skirt="#a88d6c" />
        <RouteLine pts={pts} progressKm={route.distance_km} width={5} />
      </Stage>
      <Tag x={g.x} y={g.y} o={ramp(t, a + 1.2, a + 1.8, ease)} dot={C.sand}>Прибытие — после заката</Tag>
    </AbsoluteFill>
  );
};

export const S3: React.FC<SceneProps> = ({ s, recs }) => {
  const t = useSec();
  const vo = s.lead;
  const tB = vo + 6.8; // route flight
  const tC = vo + 11.2; // plan / risk on the phone
  const tD = vo + 23.0; // what-if split
  // phone layout per shot
  const shotA = t < tB + 0.5;
  const toC = ramp(t, tC - 0.6, tC + 0.2, ease);
  const toD = ramp(t, tD - 0.4, tD + 0.6, easeInOut);
  const flightO = window01(t, tB - 0.1, tC + 0.1, 0.55);
  const phoneX = shotA ? lerp(960, 760, ramp(t, 0, 4, easeInOut)) : lerp(700, 560, toD);
  const phoneScale = shotA ? lerp(3.1, 1.05, ramp(t, 0, 1.4, easeInOut)) : lerp(1.0, 0.98, toD);
  const phoneO = shotA ? 1 - ramp(t, tB - 0.2, tB + 0.4) : toC;
  const rotY = shotA ? lerp(0, 16, ramp(t, 0.6, 5, easeInOut)) : lerp(14, 8, ramp(t, tC, tD + 4));
  const durMin = route.drive_min;
  return (
    <AbsoluteFill style={{ background: `radial-gradient(ellipse at 40% 45%, #1d2729 0%, ${C.night} 65%)` }}>
      {/* B: flight along the route */}
      {flightO > 0.001 ? (
        <AbsoluteFill style={{ opacity: flightO }}>
          <RouteFlight t={t} a={tB} b={tC + 0.2} />
          <Vignette strength={0.5} />
          <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(14,20,22,0.62) 0%, rgba(14,20,22,0) 34%, rgba(14,20,22,0) 72%, rgba(14,20,22,0.5) 100%)' }} />
          <div style={{ position: 'absolute', right: 110, top: 96, fontFamily: FONT, color: C.stone, textAlign: 'right', opacity: ramp(t, tB + 0.8, tB + 1.5, ease) }}>
            <div style={{ fontSize: 76, fontWeight: 600, letterSpacing: '-0.02em' }}>{fmtKm(Math.min(route.distance_km, lerp(0, route.distance_km, ramp(t, tB + 0.8, tB + 3.0, ease))))} км</div>
            <div style={{ fontSize: 40, fontWeight: 460, color: C.ink2, marginTop: 4 }}>≈ {Math.floor(durMin / 60)} ч {durMin % 60} мин · Актау → Бозжыра</div>
          </div>
          <Caption t={t} from={tB + 1.4} to={tC} x={110} y={900} size={40} weight={520}>Офлайн-граф дорог · 43 433 узла</Caption>
        </AbsoluteFill>
      ) : null}
      {/* D: sunset panel on the right */}
      {toD > 0.001 ? (
        <div style={{ position: 'absolute', left: lerp(1920, 900, toD), top: 90, width: 920, height: 900, borderRadius: 36, overflow: 'hidden', boxShadow: '0 40px 100px rgba(0,0,0,0.5)', border: '1px solid rgba(231,228,219,0.12)' }}>
          <div style={{ position: 'absolute', left: -500, top: -90, width: 1920, height: 1080 }}>
            <SunsetPanel t={t} a={tD + 0.4} />
          </div>
          <div style={{ position: 'absolute', left: 36, top: 30, fontFamily: FONT, color: C.ink, fontSize: 28, fontWeight: 500, opacity: ramp(t, tD + 0.8, tD + 1.4, ease) }}>
            Закат 30 ноября — 17:48
          </div>
        </div>
      ) : null}
      {/* phone */}
      <Phone x={phoneX} y={540} h={860} rotY={rotY} rotX={3} scale={phoneScale} o={phoneO}>
        <Screen id="REC-02" recs={recs} from={0} slot={tB} now={t} />
        <Screen id="REC-03" recs={recs} from={tC - 0.6} slot={vo + 15.4 - tC + 0.6} now={t} />
        <Screen id="REC-04" recs={recs} from={vo + 15.4} slot={tD - vo - 15.4} now={t} />
        <Screen id="REC-05" recs={recs} from={tD} slot={s.dur - tD} now={t} />
      </Phone>
      {/* captions */}
      <Caption t={t} from={vo + 3.9} to={tB - 0.2} x={1180} y={420} size={64} weight={600} sub="Нечёткий поиск по названиям мест">
        Бочира → Бозжыра
      </Caption>
      <Caption t={t} from={tC + 0.3} to={vo + 15.3} x={1080} y={430} size={56} weight={600} sub="Машина · топливо · вода · люди · погода">
        Проверка до выезда
      </Caption>
      <Caption t={t} from={vo + 18.8} to={tD - 0.3} x={1080} y={430} size={56} weight={600} color={C.warn} sub="Выезд в 16:00 → приложение объясняет причину и что сделать">
        Прибытие после заката
      </Caption>
      <Caption t={t} from={tD + 0.6} to={s.dur - 0.2} x={940} y={850} size={48} weight={600} sub="Пересчёт за секунду">
        Что, если?
      </Caption>
      <SceneFade dur={s.dur} inD={0.25} outD={0.6} />
    </AbsoluteFill>
  );
};
