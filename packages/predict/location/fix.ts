import type { LocationFix } from '@remiel/contracts/predict';

export function validCoordinates(lat: number, lon: number): boolean {
  return Number.isFinite(lat) && Math.abs(lat) <= 90 && Number.isFinite(lon) && Math.abs(lon) <= 180;
}

export function validLocationFix(fix: LocationFix): boolean {
  return fix?.kind === 'observed' && validCoordinates(fix.lat, fix.lon) &&
    Number.isSafeInteger(fix.t) && fix.t >= 0 && Number.isSafeInteger(fix.mono_ms) && fix.mono_ms >= 0 &&
    Number.isFinite(fix.acc_m) && fix.acc_m >= 0 && fix.acc_m <= 100_000;
}
