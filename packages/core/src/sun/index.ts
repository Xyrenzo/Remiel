// @remiel/core/sun — owner: CORE (S1). NOAA sunrise/sunset (DEF-05).
// Method: NOAA Solar Calculator equations (Meeus-based; https://gml.noaa.gov/grad/solcalc/calcdetails.html):
// geometric mean longitude/anomaly, equation of centre, apparent longitude, obliquity correction, declination,
// equation of time; hour angle for zenith 90.833° (official sunrise/sunset: refraction 34' + solar radius 16');
// one refinement iteration at the event time. Times are rounded to the nearest second.
// Used only when the trip does not give night_windows for the node (ТЗ L69). Time zone of output: UTC+5.

import type { LonLat } from '@remiel/contracts';
import { localDate } from '../time/index.ts';

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

export const SUN_METHOD =
  'NOAA Solar Calculator (Meeus), zenith 90.833° (official sunrise/sunset), 1 refinement iteration, rounded to 1 s, UTC+5';

function julianDay(y: number, m: number, d: number): number {
  if (m <= 2) { y -= 1; m += 12; }
  const a = Math.floor(y / 100);
  const b = 2 - a + Math.floor(a / 4);
  return Math.floor(365.25 * (y + 4716)) + Math.floor(30.6001 * (m + 1)) + d + b - 1524.5;
}

function sunParams(jd: number): { eqTime: number; decl: number } {
  const t = (jd - 2451545.0) / 36525.0;
  let l0 = (280.46646 + t * (36000.76983 + t * 0.0003032)) % 360;
  if (l0 < 0) l0 += 360;
  const m = 357.52911 + t * (35999.05029 - 0.0001537 * t);
  const e = 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
  const c =
    Math.sin(rad(m)) * (1.914602 - t * (0.004817 + 0.000014 * t)) +
    Math.sin(rad(2 * m)) * (0.019993 - 0.000101 * t) +
    Math.sin(rad(3 * m)) * 0.000289;
  const trueLong = l0 + c;
  const omega = 125.04 - 1934.136 * t;
  const lambda = trueLong - 0.00569 - 0.00478 * Math.sin(rad(omega));
  const seconds = 21.448 - t * (46.815 + t * (0.00059 - t * 0.001813));
  const e0 = 23 + (26 + seconds / 60) / 60;
  const eps = e0 + 0.00256 * Math.cos(rad(omega));
  const decl = deg(Math.asin(Math.sin(rad(eps)) * Math.sin(rad(lambda))));
  const y = Math.tan(rad(eps) / 2) ** 2;
  const eq =
    y * Math.sin(2 * rad(l0)) -
    2 * e * Math.sin(rad(m)) +
    4 * e * y * Math.sin(rad(m)) * Math.cos(2 * rad(l0)) -
    0.5 * y * y * Math.sin(4 * rad(l0)) -
    1.25 * e * e * Math.sin(2 * rad(m));
  return { eqTime: deg(eq) * 4, decl };
}

/** Minutes after 00:00 UTC of the given JD date, or null in polar day/night. */
function eventUtcMinutes(rise: boolean, jd: number, lat: number, lon: number): number | null {
  const calc = (j: number): number | null => {
    const { eqTime, decl } = sunParams(j);
    const cosHa = Math.cos(rad(90.833)) / (Math.cos(rad(lat)) * Math.cos(rad(decl))) - Math.tan(rad(lat)) * Math.tan(rad(decl));
    if (cosHa < -1 || cosHa > 1) return null;
    let ha = deg(Math.acos(cosHa));
    if (!rise) ha = -ha;
    return 720 - 4 * (lon + ha) - eqTime;
  };
  const first = calc(jd);
  if (first === null) return null;
  return calc(jd + first / 1440);
}

/**
 * Sunrise and sunset (epoch ms, rounded to 1 s) for a local (UTC+5) calendar date at [lon, lat].
 * Returns null fields in polar day/night.
 */
export function sunTimes(coords: LonLat, y: number, m: number, d: number): { sunrise: number | null; sunset: number | null } {
  const [lon, lat] = coords;
  const jd = julianDay(y, m, d);
  const base = Date.UTC(y, m - 1, d);
  const r = eventUtcMinutes(true, jd, lat, lon);
  const s = eventUtcMinutes(false, jd, lat, lon);
  const toMs = (mins: number | null) => (mins === null ? null : base + Math.round(mins * 60) * 1000);
  return { sunrise: toMs(r), sunset: toMs(s) };
}

export interface NoaaWindow { sunset: number; next_sunrise: number }

/**
 * Night windows around an instant: (sunset of previous local day, sunrise of this day) and
 * (sunset of this day, sunrise of next day). Epoch ms. Used for after_sunset with astronomy (ТЗ L69).
 */
export function nightWindowsAround(coords: LonLat, epochMs: number): NoaaWindow[] {
  const { y, m, d } = localDate(epochMs);
  const day0 = Date.UTC(y, m - 1, d);
  const out: NoaaWindow[] = [];
  for (const k of [-1, 0]) {
    const a = new Date(day0 + k * 86_400_000);
    const b = new Date(day0 + (k + 1) * 86_400_000);
    const ss = sunTimes(coords, a.getUTCFullYear(), a.getUTCMonth() + 1, a.getUTCDate()).sunset;
    const sr = sunTimes(coords, b.getUTCFullYear(), b.getUTCMonth() + 1, b.getUTCDate()).sunrise;
    if (ss !== null && sr !== null) out.push({ sunset: ss, next_sunrise: sr });
  }
  return out;
}
