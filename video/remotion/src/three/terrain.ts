// Terrain data (Copernicus DEM GLO-30 heights + EOxCloudless 2016 mosaic), built by scripts/build-terrain.py.
// Scene units are kilometres; x = east, z = south, y = up (heights exaggerated by EX).
import { useEffect, useState } from 'react';
import { cancelRender, continueRender, delayRender, staticFile } from 'remotion';
import * as THREE from 'three';
import meta from '../data/terrain.json';

export type AreaName = 'region' | 'bozzhyra';
export const EX = 2.6; // vertical exaggeration
export const SEA_M = -27.6;

export type Terrain = {
  name: AreaName;
  m: (typeof meta)['region'];
  heights: Float32Array;
  geometry: THREE.BufferGeometry;
  texture: THREE.Texture;
  /** lon/lat -> scene position on the surface (+lift km). */
  at: (lon: number, lat: number, liftKm?: number) => THREE.Vector3;
  heightM: (lon: number, lat: number) => number;
};

const cache = new Map<AreaName, Promise<Terrain>>();
const done = new Map<AreaName, Terrain>();

function build(name: AreaName): Promise<Terrain> {
  const m = meta[name];
  const heightsP = fetch(staticFile(`geo/${name}-height.bin`)).then((r) => r.arrayBuffer()).then((b) => new Float32Array(b));
  const texP = new Promise<THREE.Texture>((res, rej) => {
    new THREE.TextureLoader().load(staticFile(`geo/${name}-sat.jpg`), res, undefined, rej);
  });
  return Promise.all([heightsP, texP]).then(([h, tex]) => {
    const { gridW: W, gridH: H } = m;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    tex.generateMipmaps = true;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    const geo = new THREE.PlaneGeometry(m.kmW, m.kmH, W - 1, H - 1);
    geo.rotateX(-Math.PI / 2);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < W * H; i++) pos.setY(i, (h[i] / 1000) * EX);
    geo.computeVertexNormals();
    const heightM = (lon: number, lat: number) => {
      const fx = ((lon - m.west) / (m.east - m.west)) * (W - 1);
      const fy = ((m.north - lat) / (m.north - m.south)) * (H - 1);
      const x0 = Math.max(0, Math.min(W - 2, Math.floor(fx)));
      const y0 = Math.max(0, Math.min(H - 2, Math.floor(fy)));
      const tx = Math.min(1, Math.max(0, fx - x0));
      const ty = Math.min(1, Math.max(0, fy - y0));
      const a = h[y0 * W + x0], b = h[y0 * W + x0 + 1], c = h[(y0 + 1) * W + x0], d = h[(y0 + 1) * W + x0 + 1];
      return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + d * tx) * ty;
    };
    const at = (lon: number, lat: number, lift = 0) =>
      new THREE.Vector3(
        ((lon - m.west) / (m.east - m.west) - 0.5) * m.kmW,
        (Math.max(heightM(lon, lat), SEA_M) / 1000) * EX + lift,
        ((m.north - lat) / (m.north - m.south) - 0.5) * m.kmH,
      );
    const t: Terrain = { name, m, heights: h, geometry: geo, texture: tex, at, heightM };
    done.set(name, t);
    return t;
  });
}

export function useTerrain(name: AreaName): Terrain | null {
  const [t, setT] = useState<Terrain | null>(() => done.get(name) ?? null);
  const [handle] = useState(() => (done.has(name) ? null : delayRender(`terrain ${name}`, { timeoutInMilliseconds: 120000 })));
  useEffect(() => {
    if (t) return;
    if (!cache.has(name)) cache.set(name, build(name));
    cache.get(name)!.then((v) => { setT(v); if (handle !== null) continueRender(handle); }).catch((e) => cancelRender(e));
  }, [name, t, handle]);
  return t;
}
