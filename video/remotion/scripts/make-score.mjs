// Original ambient music bed for the REMIEL demo, synthesised from scratch (no samples, no third-party music).
// Writes public/music/score.wav (48 kHz, 16-bit stereo). Deterministic: same output every run.
//   node scripts/make-score.mjs [durationSeconds]
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const SR = 48000;
const DUR = Number(process.argv[2] || 176);
const N = Math.floor(SR * DUR);
const L = new Float32Array(N);
const R = new Float32Array(N);
const hz = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// chord plan: [startSec, notes (midi)], calm modal progression in D
const D = 38, A = 45, F = 41, C = 36, Bb = 34, G = 43;
const plan = [
  [0, [D, D + 7, D + 12]],
  [9, [D, A, D + 15, D + 19, D + 24]], // Dm(add9) colour
  [18, [Bb, Bb + 7, Bb + 16, Bb + 19, Bb + 23]], // Bbmaj7
  [27, [F, F + 7, F + 16, F + 19, F + 23]], // Fmaj7
  [36, [C, C + 7, C + 14, C + 16, C + 21]], // Cadd9
  [45, [D, A, D + 15, D + 19, D + 24]],
  [54, [Bb, Bb + 7, Bb + 16, Bb + 19, Bb + 23]],
  [63, [G - 12, G - 5, G + 3, G + 7, G + 10]], // Gm7
  [72, [F, F + 7, F + 16, F + 19, F + 23]],
  [81, [C, C + 7, C + 14, C + 16, C + 21]],
  [90, [D, A, D + 15, D + 19, D + 24]],
  [99, [Bb, Bb + 7, Bb + 16, Bb + 19, Bb + 23]],
  [108, [F, F + 7, F + 16, F + 19, F + 23]],
  [117, [G - 12, G - 5, G + 3, G + 7, G + 10]],
  [126, [D, A, D + 15, D + 19, D + 24]],
  [135, [Bb, Bb + 7, Bb + 16, Bb + 19, Bb + 23]],
  [144, [C, C + 7, C + 14, C + 16, C + 21]],
  [153, [Bb, Bb + 7, Bb + 14, Bb + 19, Bb + 26]],
  [162, [D, A, D + 16, D + 19, D + 24, D + 28]], // D major (add9) resolution
];
const XF = 3.2; // crossfade seconds

// deterministic noise
let seed = 1234567;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 * 2 - 1; };

for (let c = 0; c < plan.length; c++) {
  const [t0, notes] = plan[c];
  const t1 = c + 1 < plan.length ? plan[c + 1][0] : DUR;
  const a = Math.max(0, t0 - XF / 2), b = Math.min(DUR, t1 + XF / 2);
  for (let k = 0; k < notes.length; k++) {
    const f = hz(notes[k]);
    const pan = notes.length > 1 ? (k / (notes.length - 1)) * 0.6 - 0.3 : 0;
    const amp = (notes[k] < 45 ? 0.22 : 0.11) / Math.sqrt(notes.length);
    const ph1 = k * 1.7 + c, ph2 = k * 0.9 + c * 2;
    for (let i = Math.floor(a * SR); i < Math.floor(b * SR); i++) {
      const t = i / SR;
      // raised-cosine envelope in/out
      const ein = t < t0 + XF / 2 ? 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, (t - a) / XF)) : 1;
      const eout = t > t1 - XF / 2 ? 0.5 + 0.5 * Math.cos(Math.PI * Math.min(1, (t - (t1 - XF / 2)) / XF)) : 1;
      const breathe = 0.85 + 0.15 * Math.sin(2 * Math.PI * (0.07 + k * 0.013) * t + ph1);
      const s = Math.sin(2 * Math.PI * f * t + ph1) * 0.6 + Math.sin(2 * Math.PI * (f + 0.18) * t + ph2) * 0.4
        + Math.sin(2 * Math.PI * 2 * f * t) * 0.12 + Math.sin(2 * Math.PI * 3 * f * t + 1) * 0.04;
      const v = s * amp * ein * eout * breathe;
      L[i] += v * (1 - pan);
      R[i] += v * (1 + pan);
    }
  }
}

// wind: low-passed noise with slow gusts, louder in the open-landscape scenes (start, end)
let lpL = 0, lpR = 0, lp2L = 0, lp2R = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const gust = 0.55 + 0.45 * Math.sin(2 * Math.PI * 0.05 * t + 0.4) * Math.sin(2 * Math.PI * 0.031 * t + 1.3);
  const sceneLevel = t < 20 ? 1 : t > 155 ? 0.9 : 0.35;
  const cut = 0.02 + 0.015 * gust;
  lpL += cut * (rnd() - lpL); lpR += cut * (rnd() - lpR);
  lp2L += 0.05 * (lpL - lp2L); lp2R += 0.05 * (lpR - lp2R);
  L[i] += lp2L * 1.6 * gust * sceneLevel;
  R[i] += lp2R * 1.6 * gust * sceneLevel;
}

// global dynamics: soft intro, gentle lift at the title (~18 s), fade at the end
for (let i = 0; i < N; i++) {
  const t = i / SR;
  let g = Math.min(1, t / 6) * (0.75 + 0.25 * Math.min(1, Math.max(0, (t - 16) / 6)));
  if (t > DUR - 6) g *= Math.max(0, (DUR - t) / 6);
  L[i] *= g; R[i] *= g;
}

let peak = 0;
for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
const norm = 0.7 / peak;
const buf = Buffer.alloc(44 + N * 4);
buf.write('RIFF', 0); buf.writeUInt32LE(36 + N * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * norm)) * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * norm)) * 32767), 46 + i * 4);
}
const out = resolve(here, '../public/music/score.wav');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, buf);
console.log('wrote', out, DUR, 's');
