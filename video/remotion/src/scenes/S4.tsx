import React from 'react';
import { AbsoluteFill } from 'remotion';
import type { SceneProps } from '../Main';
import { C, FONT } from '../theme';
import { Caption, Honesty, Phone, Screen, SceneFade, Vignette, ease, easeInOut, lerp, ramp, useSec, window01 } from '../ui';
import { Car, ObdRig } from '../three/Car';
import { Rig, Sky, Stage } from '../three/World';

const SUN: [number, number, number] = [-0.85, 0.09, 0.5];

export const CarScene: React.FC<{ orbit: number; height?: number; dist?: number; drive?: number; lights?: number; dusk?: number }> = ({ orbit, height = 1.05, dist = 9.5, drive = 0, lights = 0, dusk = 0 }) => {
  const ang = lerp(-1.25, 0.3, orbit);
  const carX = drive * 14;
  const pos: [number, number, number] = [carX + Math.cos(ang) * dist, height, Math.sin(ang) * dist];
  return (
    <Stage>
      <Rig pos={pos} target={[carX, 0.9, 0]} fov={34} />
      <Sky top={dusk ? '#2c3946' : '#3c4c58'} horizon="#e2b98e" ground="#3a3027" sunDir={SUN} sunColor="#ffb06a" sunSize={0.0016} />
      <fog attach="fog" args={['#c9a17c', 30, 260]} />
      <hemisphereLight args={['#f6dcc0', '#5a4a3c', 0.9]} />
      <directionalLight position={[SUN[0] * 40, 7, SUN[2] * 40]} intensity={2.6} color="#ffc48d" />
      <directionalLight position={[20, 6, -14]} intensity={0.9} color="#9fc0cf" />
      <mesh rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[800, 800]} />
        <meshStandardMaterial color="#8a7158" roughness={1} />
      </mesh>
      {/* dirt track */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0]}>
        <planeGeometry args={[800, 4.2]} />
        <meshStandardMaterial color="#a3896b" roughness={1} />
      </mesh>
      {[-0.95, 0.95].map((z) => (
        <mesh key={z} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, z]}>
          <planeGeometry args={[800, 0.35]} />
          <meshStandardMaterial color="#7a6550" roughness={1} />
        </mesh>
      ))}
      <Car position={[carX, 0, 0]} rotY={0} wheelRot={-drive * 40} lights={lights} paint="#6f7b77" />
    </Stage>
  );
};

const CHAIN = ['Автомобиль', 'ELM327', 'Bluetooth', 'REMIEL', 'Рекомендации'];
const FIELDS = ['Топливо, %', 'Температура ОЖ, °C', 'Напряжение, В', 'Обороты', 'Скорость'];

const Chain: React.FC<{ t: number; a: number }> = ({ t, a }) => {
  const x0 = 260, x1 = 1660, y = 560;
  const nodes = CHAIN.map((n, i) => ({ n, x: lerp(x0, x1, i / (CHAIN.length - 1)) }));
  const draw = ramp(t, a, a + 1.6, easeInOut);
  return (
    <AbsoluteFill>
      <svg width={1920} height={1080} style={{ position: 'absolute', inset: 0 }}>
        <line x1={x0} y1={y} x2={lerp(x0, x1, draw)} y2={y} stroke="rgba(231,228,219,0.35)" strokeWidth={2} />
        {draw > 0.99 ? Array.from({ length: 7 }).map((_, i) => {
          const p = ((t - a - 1.6) * 0.28 + i / 7) % 1;
          return <circle key={i} cx={lerp(x0, x1, p)} cy={y} r={5} fill={C.tealLight} opacity={Math.sin(p * Math.PI)} />;
        }) : null}
      </svg>
      {nodes.map((nd, i) => {
        const o = ramp(t, a + i * 0.3, a + i * 0.3 + 0.5, ease);
        const hl = nd.n === 'REMIEL';
        return (
          <div key={nd.n} style={{ position: 'absolute', left: nd.x, top: y, transform: `translate(-50%, -50%) scale(${lerp(0.9, 1, o)})`, opacity: o, fontFamily: FONT }}>
            <div style={{ width: 22, height: 22, borderRadius: 11, margin: '0 auto', background: hl ? C.sand : C.stone, boxShadow: `0 0 0 8px ${hl ? 'rgba(240,181,68,0.16)' : 'rgba(231,228,219,0.10)'}` }} />
            <div style={{ position: 'absolute', top: 44, left: '50%', transform: 'translateX(-50%)', whiteSpace: 'nowrap', fontSize: 34, fontWeight: 540, color: C.stone }}>{nd.n}</div>
          </div>
        );
      })}
      {FIELDS.map((f, i) => {
        const st = a + 2.0 + i * 0.75;
        const o = window01(t, st, a + 9.2, 0.45);
        const fx = 960 + (i - 2) * 310;
        return (
          <div key={f} style={{ position: 'absolute', left: fx, top: 380 - (i % 2) * 70, transform: `translate(-50%, ${(1 - o) * 14}px)`, opacity: o, fontFamily: FONT, fontSize: 28, fontWeight: 500, color: C.ink, background: 'rgba(23,27,26,0.9)', border: '1px solid rgba(116,205,185,0.35)', borderRadius: 999, padding: '10px 20px', whiteSpace: 'nowrap' }}>{f}</div>
        );
      })}
    </AbsoluteFill>
  );
};

const Lock: React.FC<{ size?: number; color?: string }> = ({ size = 34, color = C.stone }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

export const S4: React.FC<SceneProps> = ({ s, recs }) => {
  const t = useSec();
  const vo = s.lead;
  const tB = 3.0, tC = vo + 5.0, tD = vo + 12.9;
  const aO = 1 - ramp(t, tB - 0.4, tB + 0.2);
  const bO = window01(t, tB - 0.4, tC + 0.2, 0.5);
  const cO = window01(t, tC - 0.2, tD + 0.3, 0.5);
  const dO = ramp(t, tD - 0.2, tD + 0.5, ease);
  const plug = ramp(t, vo + 2.2, vo + 3.6, easeInOut);
  const led = ramp(t, vo + 3.7, vo + 4.0) * (0.75 + 0.25 * Math.sin(t * 9));
  return (
    <AbsoluteFill style={{ background: C.night }}>
      {aO > 0.001 ? (
        <AbsoluteFill style={{ opacity: aO }}>
          <CarScene orbit={ramp(t, 0, tB + 0.3, (x) => x)} />
          <Vignette strength={0.45} />
        </AbsoluteFill>
      ) : null}
      {bO > 0.001 ? (
        <AbsoluteFill style={{ opacity: bO }}>
          <Stage>
            <Rig pos={[lerp(4.6, 3.9, ramp(t, tB, tC)), lerp(-1.2, -0.8, ramp(t, tB, tC)), lerp(5.8, 5.0, ramp(t, tB, tC))]} target={[0.1, -0.05, 0.4]} fov={30} />
            <ambientLight intensity={0.25} />
            <spotLight position={[4, -2, 4]} angle={0.7} penumbra={0.8} intensity={90} color="#ffe4c4" />
            <pointLight position={[1.5, 0.5, 2.5]} intensity={6} color="#cfe8ff" distance={8} />
            <directionalLight position={[-4, 2, 3]} intensity={0.5} color="#74cdb9" />
            <ObdRig plug={plug} led={led} />
          </Stage>
          <Vignette strength={0.7} />
          <Caption t={t} from={vo + 0.2} to={tC} x={120} y={110} size={54} weight={600} sub="Диагностический разъём OBD-II">ELM327 · OBD-II</Caption>
        </AbsoluteFill>
      ) : null}
      {cO > 0.001 ? (
        <AbsoluteFill style={{ opacity: cO, background: `radial-gradient(ellipse at 50% 50%, #1b2528 0%, ${C.night} 70%)` }}>
          <Chain t={t} a={tC + 0.2} />
          <div style={{ position: 'absolute', left: 0, right: 0, top: 790, display: 'flex', justifyContent: 'center', opacity: ramp(t, vo + 5.6, vo + 6.2, ease) }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontFamily: FONT, fontSize: 36, fontWeight: 560, color: C.stone, border: '1px solid rgba(231,228,219,0.25)', borderRadius: 999, padding: '14px 28px' }}>
              <Lock /> Только чтение
            </div>
          </div>
          <Caption t={t} from={tC + 0.4} to={tD} x={0} y={110} width={1920} align="center" size={30} weight={440} color={C.ink2}>
            Только поддерживаемые параметры — если автомобиль их передаёт
          </Caption>
        </AbsoluteFill>
      ) : null}
      {dO > 0.001 ? (
        <AbsoluteFill style={{ opacity: dO, background: `radial-gradient(ellipse at 35% 50%, #1f2a2c 0%, ${C.night} 65%)` }}>
          <Phone x={640} y={540} h={880} rotY={lerp(18, 10, ramp(t, tD, s.dur))} rotX={4} rotZ={-1}>
            <Screen id="REC-06" recs={recs} from={tD - 0.2} slot={s.dur - tD} now={t} />
          </Phone>
          <Caption t={t} from={tD + 0.5} to={s.dur - 0.3} x={1060} y={380} size={56} weight={600} sub="По уровню топлива и расходу">Уточняет запас хода</Caption>
          <Caption t={t} from={vo + 18.0} to={s.dur - 0.3} x={1060} y={600} size={40} weight={540} color={C.ink2}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 12 }}><Lock size={36} color={C.ink2} /> Управлять машиной не может</span>
          </Caption>
          <Honesty t={t} from={tD + 0.6} to={s.dur} lines={['Данные: воспроизведение записи / симулятор ELM327']} />
        </AbsoluteFill>
      ) : null}
      <SceneFade dur={s.dur} inD={0.6} outD={0.6} />
    </AbsoluteFill>
  );
};
