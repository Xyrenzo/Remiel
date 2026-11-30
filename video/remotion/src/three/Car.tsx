import React, { useMemo } from 'react';
import * as THREE from 'three';

// Generic SUV (no brand), metres. Body = extruded side profile; x forward, y up, z across.
const PROFILE: [number, number][] = [
  [-2.3, 0.42], [-2.32, 0.95], [-2.18, 1.08], [-1.75, 1.12], [-1.55, 1.78], [-1.35, 1.86], [0.55, 1.86], [0.8, 1.8],
  [1.35, 1.16], [2.15, 1.04], [2.32, 0.86], [2.3, 0.42],
];
const WINDOW: [number, number][] = [[-1.5, 1.16], [-1.36, 1.74], [0.5, 1.74], [0.72, 1.68], [1.2, 1.16]];

function extrude(pts: [number, number][], depth: number, bevel = 0.06) {
  const sh = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 8 });
  g.translate(0, 0, -depth / 2);
  return g;
}

function shadowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(128, 128, 10, 128, 128, 128);
  g.addColorStop(0, 'rgba(0,0,0,0.75)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.35)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

export const Car: React.FC<{ position?: [number, number, number]; rotY?: number; wheelRot?: number; paint?: string; lights?: number }> = ({ position = [0, 0, 0], rotY = 0, wheelRot = 0, paint = '#3d4a4c', lights = 0 }) => {
  const body = useMemo(() => extrude(PROFILE, 1.7), []);
  const win = useMemo(() => extrude(WINDOW, 1.74, 0.02), []);
  const shadow = useMemo(() => shadowTexture(), []);
  const wheels: [number, number][] = [[-1.42, 0.98], [-1.42, -0.98], [1.42, 0.98], [1.42, -0.98]];
  return (
    <group position={position} rotation={[0, rotY, 0]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
        <planeGeometry args={[6.2, 3.2]} />
        <meshBasicMaterial map={shadow} transparent depthWrite={false} />
      </mesh>
      <mesh geometry={body} castShadow>
        <meshPhysicalMaterial color={paint} roughness={0.32} metalness={0.55} clearcoat={1} clearcoatRoughness={0.12} />
      </mesh>
      <mesh geometry={win}>
        <meshPhysicalMaterial color="#0b1013" roughness={0.08} metalness={0.2} clearcoat={1} />
      </mesh>
      {/* lower cladding */}
      <mesh position={[0, 0.5, 0]}>
        <boxGeometry args={[4.66, 0.22, 1.86]} />
        <meshStandardMaterial color="#1a1d1e" roughness={0.8} />
      </mesh>
      {/* roof rails */}
      {[0.7, -0.7].map((z) => (
        <mesh key={z} position={[-0.4, 1.95, z]}>
          <boxGeometry args={[1.9, 0.05, 0.06]} />
          <meshStandardMaterial color="#202425" roughness={0.5} />
        </mesh>
      ))}
      {/* lights */}
      {[0.62, -0.62].map((z) => (
        <mesh key={`h${z}`} position={[2.33, 0.92, z]}>
          <boxGeometry args={[0.05, 0.1, 0.4]} />
          <meshStandardMaterial color="#f4efe4" emissive="#fff4dd" emissiveIntensity={0.4 + lights * 2} />
        </mesh>
      ))}
      {[0.66, -0.66].map((z) => (
        <mesh key={`t${z}`} position={[-2.35, 0.98, z]}>
          <boxGeometry args={[0.05, 0.12, 0.34]} />
          <meshStandardMaterial color="#5a1410" emissive="#c2281e" emissiveIntensity={0.3 + lights} />
        </mesh>
      ))}
      {wheels.map(([x, z]) => (
        <group key={`${x}${z}`} position={[x, 0.42, z]} rotation={[Math.PI / 2, 0, 0]}>
          <group rotation={[0, wheelRot, 0]}>
            <mesh>
              <cylinderGeometry args={[0.42, 0.42, 0.3, 40]} />
              <meshStandardMaterial color="#111314" roughness={0.9} />
            </mesh>
            <mesh position={[0, z > 0 ? 0.152 : -0.152, 0]}>
              <cylinderGeometry args={[0.27, 0.27, 0.01, 6]} />
              <meshStandardMaterial color="#9ea4a6" roughness={0.3} metalness={0.8} />
            </mesh>
          </group>
        </group>
      ))}
    </group>
  );
};

/** OBD-II socket (16 pins) and an ELM327 adapter; `plug` 0 = out, 1 = seated; `led` 0..1. */
export const ObdRig: React.FC<{ plug: number; led: number }> = ({ plug, led }) => {
  const socket = useMemo(() => {
    const outer = new THREE.Shape([new THREE.Vector2(-0.95, 0.42), new THREE.Vector2(0.95, 0.42), new THREE.Vector2(0.78, -0.42), new THREE.Vector2(-0.78, -0.42)]);
    const hole = new THREE.Path([new THREE.Vector2(-0.8, 0.3), new THREE.Vector2(-0.66, -0.3), new THREE.Vector2(0.66, -0.3), new THREE.Vector2(0.8, 0.3)]);
    outer.holes.push(hole);
    const g = new THREE.ExtrudeGeometry(outer, { depth: 0.5, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 3 });
    g.translate(0, 0, -0.5);
    return g;
  }, []);
  const plugGeo = useMemo(() => {
    const s = new THREE.Shape([new THREE.Vector2(-0.77, 0.28), new THREE.Vector2(0.77, 0.28), new THREE.Vector2(0.64, -0.28), new THREE.Vector2(-0.64, -0.28)]);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.42, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 2 });
    g.translate(0, 0, -0.42);
    return g;
  }, []);
  const z = 0.02 + (1 - plug) * 1.25;
  return (
    <group>
      {/* dashboard underside panel */}
      <mesh position={[0, 0, -0.52]}>
        <boxGeometry args={[6, 3.5, 0.04]} />
        <meshStandardMaterial color="#2a2f31" roughness={0.7} />
      </mesh>
      <mesh geometry={socket}>
        <meshStandardMaterial color="#121415" roughness={0.6} />
      </mesh>
      {Array.from({ length: 16 }).map((_, i) => {
        const row = i < 8 ? 0.12 : -0.12;
        const x = -0.56 + (i % 8) * 0.16;
        return (
          <mesh key={i} position={[x, row, -0.42]}>
            <boxGeometry args={[0.05, 0.08, 0.12]} />
            <meshStandardMaterial color="#c9a45c" roughness={0.3} metalness={0.9} />
          </mesh>
        );
      })}
      <group position={[0, 0, z]}>
        <mesh geometry={plugGeo}>
          <meshStandardMaterial color="#232829" roughness={0.5} />
        </mesh>
        <mesh position={[0, 0.05, 0.62]}>
          <boxGeometry args={[1.7, 0.82, 0.7]} />
          <meshPhysicalMaterial color="#3a4e55" roughness={0.3} clearcoat={0.8} />
        </mesh>
        <mesh position={[0.56, 0.3, 0.98]}>
          <sphereGeometry args={[0.055, 20, 20]} />
          <meshStandardMaterial color="#1c3a2a" emissive="#5fe08f" emissiveIntensity={led * 1.6} />
        </mesh>
        <pointLight position={[0.62, 0.36, 1.2]} color="#5fe08f" intensity={led * 0.4} distance={1.5} />
      </group>
    </group>
  );
};
