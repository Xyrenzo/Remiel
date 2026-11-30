import React, { useMemo } from 'react';
import * as THREE from 'three';

// The six faces of the REMIEL mark, from assets/icon.svg (viewBox 160×160).
export const MARK_FACES: [number, number][][] = [
  [[24, 35], [72, 58], [72, 83], [36, 64]],
  [[136, 35], [88, 58], [88, 83], [124, 64]],
  [[39, 77], [72, 94], [72, 115], [50, 100]],
  [[121, 77], [88, 94], [88, 115], [110, 100]],
  [[80, 36], [90, 51], [80, 66], [70, 51]],
  [[80, 84], [87, 121], [80, 133], [73, 121]],
];
const LAND = ['#9c7a52', '#b8946a', '#7f6446', '#cdb48e', '#8d7a60', '#a98d68'];
const STONE = new THREE.Color('#e7e4db');

// deterministic scatter for the assembly
const SCATTER: { p: [number, number, number]; r: [number, number, number] }[] = [
  { p: [-3.4, 1.6, -2.5], r: [1.2, -0.8, 0.6] },
  { p: [3.6, 1.9, -1.8], r: [-0.9, 1.1, -0.5] },
  { p: [-2.9, -2.2, -1.2], r: [0.7, 1.4, 0.9] },
  { p: [3.1, -2.0, -2.8], r: [-1.3, -0.6, 1.0] },
  { p: [0.4, 3.1, -3.4], r: [1.6, 0.4, -1.2] },
  { p: [-0.3, -3.3, -2.2], r: [-1.0, -1.5, 0.3] },
];

/** k[i] in 0..1 = assembly progress of face i; colour 0 = landscape tones, 1 = stone. */
export const Logo3D: React.FC<{ k: number[]; colour: number; depth?: number; position?: [number, number, number]; scale?: number; rotY?: number }> = ({ k, colour, depth = 0.16, position = [0, 0, 0], scale = 1, rotY = 0 }) => {
  const geos = useMemo(() => MARK_FACES.map((face) => {
    const shape = new THREE.Shape(face.map(([x, y]) => new THREE.Vector2((x - 80) / 40, -(y - 84) / 40)));
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: 0.018, bevelThickness: 0.02, bevelSegments: 3 });
    g.translate(0, 0, -depth / 2);
    g.computeBoundingBox();
    const c = new THREE.Vector3(); g.boundingBox!.getCenter(c);
    g.translate(-c.x, -c.y, 0);
    return { g, c };
  }), [depth]);
  return (
    <group position={position} scale={scale} rotation={[0, rotY, 0]}>
      {geos.map(({ g, c }, i) => {
        const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, k[i])), 3);
        const s = SCATTER[i];
        const pos: [number, number, number] = [c.x + s.p[0] * (1 - e), c.y + s.p[1] * (1 - e), s.p[2] * (1 - e)];
        const rot: [number, number, number] = [s.r[0] * (1 - e), s.r[1] * (1 - e), s.r[2] * (1 - e)];
        const col = new THREE.Color(LAND[i]).lerp(STONE, colour);
        return (
          <mesh key={i} geometry={g} position={pos} rotation={rot}>
            <meshStandardMaterial color={col} roughness={0.55} metalness={0.05} transparent opacity={Math.min(1, k[i] * 3)} />
          </mesh>
        );
      })}
    </group>
  );
};

/** Flat SVG mark (for 2D layers). */
export const MarkSvg: React.FC<{ size: number; color?: string; bg?: string | null; style?: React.CSSProperties }> = ({ size, color = '#e7e4db', bg = '#12191c', style }) => (
  <svg width={size} height={size} viewBox="0 0 160 160" style={style}>
    {bg ? <rect width="160" height="160" rx="30" fill={bg} /> : null}
    <g fill={color}>{MARK_FACES.map((f, i) => <path key={i} d={`M${f.map((p) => p.join(' ')).join(' L')} Z`} />)}</g>
  </svg>
);
