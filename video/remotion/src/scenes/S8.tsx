import React from 'react';
import { AbsoluteFill } from 'remotion';
import * as THREE from 'three';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { Caption, Phone, Screen, SceneFade, Vignette, ease, easeInOut, lerp, ramp, useSec, window01 } from '../ui';
import { useTerrain } from '../three/terrain';
import { RegionBackdrop, Rig, Sky, Stage, TerrainMesh } from '../three/World';
import { MarkSvg } from '../three/Logo3D';

/** Sunset over Bozzhyra (detail DEM + z13 imagery), slow orbital pull-back with rise; stars come out. */
const Bozzhyra: React.FC<{ t: number; dur: number }> = ({ t, dur }) => {
  const ter = useTerrain('bozzhyra');
  const reg = useTerrain('region');
  if (!ter) return null;
  const k = ramp(t, 0, dur - 2.5, easeInOut);
  const c = ter.at(54.142, 43.417, 0);
  const ang = lerp(0.55, 0.55 + 0.7, k); // ~40°
  const dist = lerp(6.5, 11.5, k);
  const pos = new THREE.Vector3(c.x + Math.sin(ang) * dist, c.y + lerp(1.6, 3.6, k), c.z + Math.cos(ang) * dist);
  const target = c.clone().add(new THREE.Vector3(-1.5, 0.15, -1));
  const dusk = ramp(t, 1, dur - 2, (x) => x);
  const sun: [number, number, number] = [-0.85, lerp(0.05, -0.02, dusk), 0.53];
  const top = new THREE.Color('#3b4d5a').lerp(new THREE.Color('#0d151c'), dusk);
  const hor = new THREE.Color('#e6ad78').lerp(new THREE.Color('#6b4a3c'), dusk);
  const h = `#${hor.getHexString()}`;
  return (
    <Stage>
      <Rig pos={pos} target={target} fov={42} />
      <Sky top={`#${top.getHexString()}`} horizon={h} ground={h} sunDir={sun} sunColor="#ffa860" sunSize={0.0014} stars={ramp(t, dur * 0.45, dur - 1, ease) * 0.9} />
      <fog attach="fog" args={[h, 8, 40]} />
      <hemisphereLight args={['#f2d6b8', '#1d1b1f', lerp(0.55, 0.25, dusk)]} />
      <directionalLight position={[sun[0] * 60, 3, sun[2] * 60]} intensity={lerp(2.6, 0.9, dusk)} color="#ffae6e" />
      <TerrainMesh t={ter} tint="#f0e2d0" dim={lerp(1, 0.6, dusk)} />
      <RegionBackdrop detail={ter} region={reg} tint="#f0e2d0" dim={lerp(1, 0.6, dusk)} />
    </Stage>
  );
};

export const S8: React.FC<SceneProps> = ({ s, recs }) => {
  const t = useSec();
  const vo = s.lead;
  const logoO = ramp(t, vo + 4.6, vo + 6.4, easeInOut);
  const titleO = ramp(t, vo + 6.4, vo + 7.3, ease);
  return (
    <AbsoluteFill style={{ background: C.night }}>
      <Bozzhyra t={t} dur={s.dur} />
      <Vignette strength={0.5} />
      <AbsoluteFill style={{ background: 'linear-gradient(180deg, rgba(10,14,16,0.35) 0%, rgba(10,14,16,0) 40%, rgba(10,14,16,0) 65%, rgba(10,14,16,0.55) 100%)' }} />
      <Phone x={1530} y={590} h={700} rotY={-14} rotX={4} o={window01(t, 0.3, vo + 4.8, 0.7)}>
        <Screen id="REC-12" recs={recs} from={0} slot={vo + 4.8} now={t} />
      </Phone>
      <Caption t={t} from={vo + 1.3} to={vo + 5.4} x={140} y={440} size={66} weight={600} width={1100}>
        Красота Мангистау —<br />для тех, кто готов.
      </Caption>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 250, display: 'flex', flexDirection: 'column', alignItems: 'center', fontFamily: FONT, opacity: logoO }}>
        <MarkSvg size={190} bg={null} color={C.stone} style={{ opacity: lerp(0.3, 1, logoO), filter: 'drop-shadow(0 8px 30px rgba(0,0,0,0.45))' }} />
        <div style={{ marginTop: 26, fontSize: 104, fontWeight: 620, letterSpacing: '0.14em', color: C.stone, opacity: titleO, transform: `translateY(${(1 - titleO) * 12}px)`, textShadow: '0 4px 30px rgba(0,0,0,0.4)' }}>REMIEL</div>
        <div style={{ marginTop: 10, fontSize: 32, fontWeight: 460, color: C.ink, opacity: titleO }}>SafeTrip Mangystau · AI Hackathon 2026</div>
      </div>
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 40, textAlign: 'center', fontFamily: FONT, fontSize: 19, color: 'rgba(238,241,239,0.78)', opacity: ramp(t, vo + 6.6, vo + 7.4) }}>
        Данные: © OpenStreetMap contributors (ODbL) · Copernicus DEM GLO-30 · EOxCloudless 2016 (EOX IT Services, CC BY 4.0)
      </div>
      <SceneFade dur={s.dur} inD={0.8} outD={1.6} />
    </AbsoluteFill>
  );
};
