import { Line } from '@react-three/drei';
import { useThree } from '@react-three/fiber';
import React, { useMemo } from 'react';
import { ThreeCanvas } from '@remotion/three';
import { useVideoConfig } from 'remotion';
import * as THREE from 'three';
import { SEA_M, EX, type Terrain } from './terrain';
import route from '../data/route.json';

export type V3 = [number, number, number];

/** Camera driven by props (every value must come from useCurrentFrame upstream). */
export const Rig: React.FC<{ pos: THREE.Vector3 | V3; target: THREE.Vector3 | V3; fov?: number; roll?: number }> = ({ pos, target, fov = 40, roll = 0 }) => {
  const { camera } = useThree();
  const p = Array.isArray(pos) ? new THREE.Vector3(...pos) : pos;
  const t = Array.isArray(target) ? new THREE.Vector3(...target) : target;
  camera.position.copy(p);
  camera.up.set(Math.sin(roll), Math.cos(roll), 0);
  camera.lookAt(t);
  const pc = camera as THREE.PerspectiveCamera;
  if (pc.fov !== fov) { pc.fov = fov; }
  pc.near = 0.05; pc.far = 2000;
  pc.updateProjectionMatrix();
  return null;
};

const skyVert = /* glsl */ `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`;
const skyFrag = /* glsl */ `
uniform vec3 top; uniform vec3 horizon; uniform vec3 ground; uniform vec3 sunDir; uniform vec3 sunColor; uniform float sunSize; uniform float stars;
varying vec3 vDir;
float hash(vec3 p){ p = fract(p*0.3183099+.1); p*=17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
void main(){
  vec3 d = normalize(vDir);
  float h = d.y;
  vec3 col = mix(horizon, top, smoothstep(0.0, 0.6, h));
  col = mix(col, ground, 1.0 - smoothstep(-0.08, 0.0, h));
  float s = max(dot(d, normalize(sunDir)), 0.0);
  col += sunColor * (pow(s, 8.0) * 0.18 + pow(s, 80.0) * 0.4 + smoothstep(1.0 - sunSize, 1.0, s) * 1.2);
  if (stars > 0.0 && h > 0.05) {
    vec3 g = floor(d * 380.0);
    float r = hash(g);
    float st = step(0.9975, r) * smoothstep(0.05, 0.3, h);
    col += vec3(st * stars * (0.5 + 0.5 * fract(r * 91.0)));
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export const Sky: React.FC<{ top: string; horizon: string; ground?: string; sunDir: V3; sunColor?: string; sunSize?: number; stars?: number }> = ({ top, horizon, ground = '#1a1d1c', sunDir, sunColor = '#ffcf8a', sunSize = 0.0006, stars = 0 }) => {
  const uniforms = useMemo(() => ({
    top: { value: new THREE.Color() }, horizon: { value: new THREE.Color() }, ground: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color() }, sunSize: { value: 0 }, stars: { value: 0 },
  }), []);
  uniforms.top.value.set(top); uniforms.horizon.value.set(horizon); uniforms.ground.value.set(ground);
  uniforms.sunDir.value.set(...sunDir); uniforms.sunColor.value.set(sunColor); uniforms.sunSize.value = sunSize; uniforms.stars.value = stars;
  return (
    <mesh renderOrder={-1} frustumCulled={false}>
      <sphereGeometry args={[1500, 48, 24]} />
      <shaderMaterial side={THREE.BackSide} depthWrite={false} fog={false} uniforms={uniforms} vertexShader={skyVert} fragmentShader={skyFrag} />
    </mesh>
  );
};

/** Satellite-textured terrain mesh + Caspian water plane. `tint` calms the satellite colours. */
export const TerrainMesh: React.FC<{ t: Terrain; tint?: string; dim?: number; water?: boolean; skirt?: string }> = ({ t, tint = '#efe9df', dim = 1, water = false, skirt }) => {
  const color = useMemo(() => new THREE.Color(tint).multiplyScalar(dim), [tint, dim]);
  return (
    <group>
      <mesh geometry={t.geometry} receiveShadow castShadow>
        <meshStandardMaterial map={t.texture} color={color} roughness={1} metalness={0} />
      </mesh>
      {water ? (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, (SEA_M / 1000) * EX + 0.004, 0]}>
          <planeGeometry args={[t.m.kmW * 3, t.m.kmH * 3]} />
          <meshStandardMaterial color={new THREE.Color('#13303a').multiplyScalar(dim)} roughness={0.35} metalness={0.1} />
        </mesh>
      ) : null}
      {skirt ? (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, (t.m.minH / 1000) * EX - 0.03, 0]}>
          <planeGeometry args={[t.m.kmW * 8, t.m.kmH * 12]} />
          <meshStandardMaterial color={new THREE.Color(skirt).multiplyScalar(dim)} roughness={1} />
        </mesh>
      ) : null}
    </group>
  );
};

/** ThreeCanvas with neutral tone mapping (keeps satellite colours honest). */
export const Stage: React.FC<{ children: React.ReactNode; exposure?: number }> = ({ children, exposure = 1 }) => {
  const { width, height } = useVideoConfig();
  return (
    <ThreeCanvas width={width} height={height} gl={{ antialias: true }} onCreated={({ gl }) => { gl.toneMapping = THREE.NeutralToneMapping; gl.toneMappingExposure = exposure; }}>
      {children}
    </ThreeCanvas>
  );
};

export type RoutePt = { p: THREE.Vector3; km: number; nc: boolean; unpaved: boolean; lon: number; lat: number };

export function routePoints(t: Terrain, src: { points: number[][] } = route, lift = 0.14): RoutePt[] {
  return src.points.map(([lon, lat, km, nc, up]) => ({ p: t.at(lon, lat, lift), km, nc: nc === 1, unpaved: up === 1, lon, lat }));
}

/** Point on the route at a given km (linear interpolation). */
export function atKm(pts: RoutePt[], km: number): THREE.Vector3 {
  if (km <= pts[0].km) return pts[0].p.clone();
  for (let i = 1; i < pts.length; i++) if (pts[i].km >= km) {
    const a = pts[i - 1], b = pts[i];
    const f = (km - a.km) / Math.max(1e-6, b.km - a.km);
    return a.p.clone().lerp(b.p, f);
  }
  return pts[pts.length - 1].p.clone();
}

/** Route drawn up to `progressKm`; unpaved parts dashed (the app's rule: dashed = estimated / unknown road). */
export const RouteLine: React.FC<{ pts: RoutePt[]; progressKm: number; color?: string; width?: number; opacity?: number; dashUnpaved?: boolean }> = ({ pts, progressKm, color = '#f0b544', width = 4, opacity = 1, dashUnpaved = true }) => {
  const runs = useMemo(() => {
    const out: { unpaved: boolean; pts: RoutePt[] }[] = [];
    for (const p of pts) {
      const last = out[out.length - 1];
      const u = dashUnpaved && p.unpaved;
      if (!last || last.unpaved !== u) { const r = { unpaved: u, pts: last ? [last.pts[last.pts.length - 1]] : [] }; r.pts.push(p); out.push(r); }
      else last.pts.push(p);
    }
    // merge tiny runs into the previous to avoid flicker
    return out;
  }, [pts, dashUnpaved]);
  return (
    <group>
      {runs.map((r, i) => {
        const vis = r.pts.filter((p) => p.km <= progressKm);
        if (vis.length < 1 || r.pts[0].km > progressKm) return null;
        const end = vis[vis.length - 1];
        const next = r.pts[vis.length];
        const line = vis.map((p) => p.p);
        if (next && progressKm > end.km) line.push(end.p.clone().lerp(next.p, (progressKm - end.km) / Math.max(1e-6, next.km - end.km)));
        if (line.length < 2) return null;
        return (
          <Line key={i} points={line} color={color} lineWidth={width} transparent opacity={opacity} depthTest={false} renderOrder={5}
            dashed={r.unpaved} dashSize={r.unpaved ? 0.9 : 1} gapSize={r.unpaved ? 0.7 : 0} />
        );
      })}
    </group>
  );
};

/** Pale band along no-coverage stretches (coverage model, low confidence → «визуализация»). */
export const CoverageGap: React.FC<{ pts: RoutePt[]; opacity: number; width?: number }> = ({ pts, opacity, width = 26 }) => {
  const runs = useMemo(() => {
    const out: THREE.Vector3[][] = []; let cur: THREE.Vector3[] | null = null;
    for (const p of pts) { if (p.nc) { if (!cur) { cur = []; out.push(cur); } cur.push(p.p); } else cur = null; }
    return out.filter((r) => r.length > 3);
  }, [pts]);
  if (opacity <= 0.001) return null;
  return (
    <group>
      {runs.map((r, i) => <Line key={i} points={r} color="#a9bcc4" lineWidth={width} transparent opacity={opacity * 0.2} depthTest={false} renderOrder={4} />)}
    </group>
  );
};

/** The regional terrain placed under a detail area so the horizon is real land, not the edge of the tile. */
export const RegionBackdrop: React.FC<{ detail: Terrain; region: Terrain | null; tint?: string; dim?: number }> = ({ detail, region, tint = '#efe6da', dim = 1 }) => {
  if (!region) return null;
  const lonC = (detail.m.west + detail.m.east) / 2;
  const latC = (detail.m.south + detail.m.north) / 2;
  const c = region.at(lonC, latC, 0);
  return (
    <group position={[-c.x, -0.045, -c.z]}>
      <TerrainMesh t={region} tint={tint} dim={dim} skirt="#8a7056" />
    </group>
  );
};
