import * as THREE from 'three';

/** Project a world point to screen pixels for a camera defined like <Rig>. */
export function project(p: THREE.Vector3, pos: THREE.Vector3, target: THREE.Vector3, fov: number, w: number, h: number) {
  const cam = new THREE.PerspectiveCamera(fov, w / h, 0.05, 2000);
  cam.position.copy(pos);
  cam.lookAt(target);
  cam.updateMatrixWorld();
  cam.updateProjectionMatrix();
  const v = p.clone().project(cam);
  return { x: (v.x * 0.5 + 0.5) * w, y: (-v.y * 0.5 + 0.5) * h, visible: v.z < 1 && v.z > -1 };
}

/** Catmull-Rom path through keyframes, sampled with t in 0..1. */
export function path(points: [number, number, number][]): (t: number) => THREE.Vector3 {
  const c = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)), false, 'centripetal');
  return (t: number) => c.getPoint(Math.min(1, Math.max(0, t)));
}
