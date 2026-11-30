// Use the same codec in Node, a WebView and the embedded JS bridge.
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const validBase64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u;

export function packVector(vector: ArrayLike<number>): string {
  let peak = 0;
  for (let i = 0; i < vector.length; i++) peak = Math.max(peak, Math.abs(vector[i]!));
  const bytes = Uint8Array.from(vector, value => 127 + Math.round(127 * value / peak));
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = bytes[i + 1] ?? 0;
    const c = bytes[i + 2] ?? 0;
    result += alphabet[a >> 2]! + alphabet[((a & 3) << 4) | (b >> 4)]!;
    result += i + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)]! : '=';
    result += i + 2 < bytes.length ? alphabet[c & 63]! : '=';
  }
  return result;
}

export function unpackVector(encoded: string, dimensions: number): Float32Array | undefined {
  const padding = (3 - dimensions % 3) % 3;
  if (encoded.length !== Math.ceil(dimensions / 3) * 4 ||
      encoded.indexOf('=') !== (padding ? encoded.length - padding : -1) ||
      !validBase64.test(encoded)) return undefined;
  const vector = new Float32Array(dimensions);
  for (let i = 0, j = 0; i < encoded.length; i += 4, j += 3) {
    const a = alphabet.indexOf(encoded[i]!);
    const b = alphabet.indexOf(encoded[i + 1]!);
    const c = alphabet.indexOf(encoded[i + 2]!);
    const d = alphabet.indexOf(encoded[i + 3]!);
    vector[j] = ((a << 2) | (b >> 4)) - 127;
    if (j + 1 < dimensions) vector[j + 1] = (((b & 15) << 4) | (c >> 2)) - 127;
    if (j + 2 < dimensions) vector[j + 2] = (((c & 3) << 6) | d) - 127;
  }
  let sum = 0;
  for (const value of vector) {
    if (value > 127) return undefined;
    sum += value * value;
  }
  if (sum === 0) return undefined;
  const norm = Math.sqrt(sum);
  return vector.map(value => value / norm);
}

export function dot(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error('Embedding dimensions differ');
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}

export function isVector(vector: ArrayLike<number> | undefined, dimensions: number): boolean {
  if (!vector || vector.length !== dimensions) return false;
  const norm = dot(vector, vector);
  return Number.isFinite(norm) && Math.abs(norm - 1) < 0.002;
}
