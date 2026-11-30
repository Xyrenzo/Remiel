/** Reads the packaged road graph. The file is gzip; a server that already unpacked it is accepted too. */
export async function readBundledGraph(url: URL | string, load: typeof fetch = fetch): Promise<string> {
  const response = await load(url);
  if (!response.ok) throw new Error(`Packaged road graph is missing (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return new TextDecoder().decode(bytes);
  const unpacked = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Response(unpacked).text();
}
