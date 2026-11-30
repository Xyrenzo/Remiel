// Downloadable chat models. data/manifests/models.json is the single record of versions, sizes,
// digests and licences; entries with role "chat-llm" are the ones the app offers.
import manifest from "../../../../data/manifests/models.json" with { type: "json" };
import { isTemplateName } from "./templates.ts";
import type { TemplateName } from "./templates.ts";

export type ModelTier = "default" | "light" | "mini" | "alternative" | "imported";

export interface CatalogModel {
  id: string;
  name: string;
  tier: ModelTier;
  /** Relative to the app's models directory. */
  path: string;
  /** Revision-pinned download address; null for imported files. */
  url: string | null;
  repository: string | null;
  bytes: number;
  sha256: string;
  template: TemplateName;
  license: string | null;
  licenseUrl: string | null;
  /** Attribution the licence asks the app to show. */
  notice: string | null;
  /** Total RAM of the phone as sold, in GB. */
  minRamGb: number;
  /** Memory the loaded model takes besides weights, cache and buffers: the recurrent state of hybrid models. */
  stateBytes: number;
  contextTokens: number;
}

interface ManifestEntry {
  role: string;
  id?: string;
  name?: string;
  tier?: string;
  repository: string;
  revision: string;
  license: string;
  license_source: string;
  license_notice?: string | null;
  template?: string;
  min_ram_gb?: number;
  state_bytes?: number;
  context_tokens?: number;
  files: { path: string; url?: string; bytes: number; sha256: string }[];
}

const tiers: readonly ModelTier[] = ["default", "light", "mini", "alternative"];

/**
 * Qwen3.5 is a hybrid model with a recurrent state, which llamatik 1.10.1 allocates with sixteen
 * snapshots (19 MiB each).
 */
export const HYBRID_STATE_BYTES = 340e6;

export function readCatalog(entries: readonly ManifestEntry[]): CatalogModel[] {
  return entries.filter(entry => entry.role === "chat-llm").map(entry => {
    const file = entry.files[0];
    const tier = tiers.find(value => value === entry.tier);
    const pinnedUrl = `https://huggingface.co/${entry.repository}/resolve/${entry.revision}/${file?.path}`;
    if (!entry.id || !entry.name || !tier || entry.files.length !== 1 || !file || !isTemplateName(entry.template) ||
        !/^[a-f0-9]{40}$/.test(entry.revision) || !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isInteger(file.bytes) ||
        file.bytes <= 0 || file.url !== pinnedUrl || !entry.min_ram_gb || !entry.context_tokens) {
      throw new Error(`Incomplete chat model entry in models.json: ${entry.id ?? entry.repository}`);
    }
    return {
      id: entry.id, name: entry.name, tier, path: `llm/${file.path}`,
      url: file.url,
      repository: entry.repository, bytes: file.bytes, sha256: file.sha256, template: entry.template,
      license: entry.license, licenseUrl: entry.license_source, notice: entry.license_notice ?? null,
      minRamGb: entry.min_ram_gb, stateBytes: entry.state_bytes ?? 0, contextTokens: entry.context_tokens,
    };
  }).sort((a, b) => tiers.indexOf(a.tier) - tiers.indexOf(b.tier));
}

export const chatCatalog: readonly CatalogModel[] = readCatalog(manifest.models as ManifestEntry[]);
