// Contract area: kb
// Owner: DATA-KB (S5b)
// Scope: KB place record, fields addressable as kb:place:<id>#<field>, sources, per-field i18n status
// Consumers: AI (entity linking, retrieval, answers), UI (place card, citation viewer), RISK (sacred rules)
// Rules: types + pure validators only, no runtime deps; prefix exported names when ambiguous across areas.
//
// File format: data/kb/places.jsonl, one KbPlace per line, UTF-8, sorted by id.
// Invariants:
//   - A field is present only when a source supports it. Absent key == "not in the KB" (the assistant
//     must refuse and name the missing field). There are no empty strings and no placeholder texts.
//   - Every field text exists in all three languages; each language version carries its own status.
//   - Every field and every record points at entries of `sources[]` (url + access date).
//   - Nothing is human-verified until a KbTextStatus says 'reviewed_user'.

export const KB_SCHEMA_VERSION = '1.0.0';

export const KB_LANGS = ['kk', 'ru', 'en'] as const;
export type KbLang = (typeof KB_LANGS)[number];

export const KB_PLACE_TYPES = [
  'sacred_site', // active shrine / necropolis / underground mosque; visiting rules matter
  'mosque', // other place of worship (town mosque, church)
  'natural_landmark',
  'heritage_site', // archaeological / historical monument that is not a shrine
  'protected_area',
  'viewpoint',
  'attraction',
  'museum',
  'visitor_center',
  'settlement',
  'fuel_station',
  'water_source',
  'medical_facility',
  'emergency_service', // fire station / DChS unit
  'police',
  'accommodation',
  'organization', // official body that publishes contacts (tourism department, DChS ...)
  'zone', // administrative / legal zone without a single point (e.g. border zone)
] as const;
export type KbPlaceType = (typeof KB_PLACE_TYPES)[number];

/** Named fields. `kb:place:<id>#<field>` may only use these names. */
export const KB_FIELD_NAMES = [
  'description',
  'rules', // visiting rules. Sacred sites: only from confirmed sources, otherwise the field is absent
  'hours',
  'contacts', // official contacts of organisations only; never private persons
  'water',
  'fuel',
  'medical',
  'access', // how to get there: road type, distance stated by a source (never computed by an LLM)
  'safety',
  'permit', // permit / ticket / border-zone requirements
  'heritage', // UNESCO / national protection status (World Heritage List vs Tentative List)
  'status', // operational status notes (closed season, under construction ...) with as_of
  'price', // fees a source states (entry, trails, camping, vehicles); never estimated
  'etiquette', // general or unofficial visiting etiquette, labelled as such; never counts as `rules`
  'accommodation', // lodging a source states for the place
  // Derived from the project's own data: basis 'inferred', the text says what is not confirmed.
  'elevation', // DEM samples at and around the mapped point
  'road', // road-graph surfaces on the way from Aktau; passenger-car suitability is never claimed
  'coverage', // modelled mobile coverage plus published operator reports
  'nearby_lodging', // nearest KB records by road distance
  'nearby_fuel',
  'nearby_water',
  'nearby_medical',
] as const;
export type KbFieldName = (typeof KB_FIELD_NAMES)[number];

/** Review status of one language version. Same vocabulary as docs/l10n_review.csv. */
export const KB_TEXT_STATUSES = ['machine_translated', 'needs_review', 'reviewed_user', 'disputed'] as const;
export type KbTextStatus = (typeof KB_TEXT_STATUSES)[number];

/**
 * How a text version came to be.
 *  source     — wording taken from a source published in this language (licence permits it)
 *  authored   — summary of sourced facts written by an AI assistant in this language
 *  translated — machine translation of another language version of the same field
 *  osm_tag    — value copied from an OpenStreetMap tag (names)
 *  wikidata   — label copied from Wikidata (CC0)
 *  translit   — rule-based transliteration of a name
 */
export const KB_TEXT_ORIGINS = ['source', 'authored', 'translated', 'osm_tag', 'wikidata', 'translit'] as const;
export type KbTextOrigin = (typeof KB_TEXT_ORIGINS)[number];

export interface KbTextMeta {
  origin: KbTextOrigin;
  status: KbTextStatus;
  /** Set for origin 'translated' / 'translit': the language it was made from. */
  from?: KbLang;
}

export type KbLocalized = Record<KbLang, string>;
export type KbLocalizedMeta = Record<KbLang, KbTextMeta>;

/**
 * stated   — a cited source says this
 * inferred — derived by us from data (e.g. fuel types from OSM fuel:* tags); `method` is mandatory and
 *            UI/assistant must not present it as confirmed
 */
export type KbBasis = 'stated' | 'inferred';
export type KbConfidence = 'high' | 'medium' | 'low';

export interface KbField {
  text: KbLocalized;
  i18n: KbLocalizedMeta;
  /** Non-empty; ids of KbPlace.sources. */
  source_ids: string[];
  basis: KbBasis;
  method?: string;
  confidence: KbConfidence;
  /** ISO date the fact refers to, when the source is time-sensitive (news, season, opening). */
  as_of?: string;
  /** Source disagreements or caveats for reviewers (English, not shown to tourists). */
  notes?: string;
  /** The words of a cited source that the text rests on, for reviewers (tools/data/kb/verify_quotes.py). */
  quotes?: { source_id: string; text: string }[];
  /**
   * Who the text applies to. `general`: guidance an official body publishes for every place of this kind
   * (e.g. conduct in any mosque), not rules issued for this site. Absent means `site`.
   */
  scope?: 'site' | 'general';
}

export const KB_SOURCE_KINDS = [
  'unesco', 'official', 'law', 'osm', 'wikidata', 'media', 'guide',
  'encyclopedia', // Wikipedia, Wikivoyage (CC BY-SA)
  'dataset', // project data and open datasets behind inferred fields
] as const;
/** 'guide' (commercial tourist sites) and 'media' are never sufficient for `rules` or `contacts`. */
export type KbSourceKind = (typeof KB_SOURCE_KINDS)[number];

export interface KbSource {
  /** Unique inside the record, e.g. "osm", "unesco-list". */
  id: string;
  kind: KbSourceKind;
  url: string;
  title: string;
  publisher: string;
  license: string;
  /** Date we retrieved it, YYYY-MM-DD. */
  accessed_at: string;
}

export interface KbGeo {
  /** Source entry that gives the coordinates. */
  source_id: string;
  /** e.g. osm_node, osm_way_centroid, osm_relation_representative_point, wikidata_p625 */
  method: string;
  confidence: KbConfidence;
  note?: string;
}

/** Link to the routing graph (data/geo). null node_id == not linked; never guess a node. */
export interface KbGraphLink {
  node_id: string | null;
  snap_distance_m: number | null;
  /** SHA-256 of the roads file the link was computed against. */
  graph_sha256: string | null;
}

/**
 * unesco: 'world_heritage' means inscribed on the World Heritage List;
 * 'tentative_list' means NOT inscribed — only on the State Party's Tentative List.
 */
export interface KbUnescoStatus {
  status: 'world_heritage' | 'tentative_list';
  property: string;
  /** whc.unesco.org reference number (list id or tentative list ref). */
  ref: string;
  /** Inscription year, or Tentative List submission year. */
  year: number;
  /** Committee decision, only for inscribed properties, e.g. "48 COM 8B.20". */
  decision: string | null;
  url: string;
}

export interface KbFlags {
  sacred: boolean;
  unesco: KbUnescoStatus | null;
  /** Key place of user review batch 1 and of the brief (§6.1). */
  key_place: boolean;
}

export interface KbPlace {
  /** Stable ASCII slug, [a-z0-9-]. Used in citations and tie-breaks (smaller id wins). */
  id: string;
  type: KbPlaceType;
  names: KbLocalized;
  names_i18n: KbLocalizedMeta;
  /** Spelling variants, transliterations (kk Cyrillic/Latin, ru, en), common misspellings. No duplicates of names. */
  aliases: string[];
  /** [lon, lat] WGS84, GeoJSON order. null only for type 'zone' / 'organization' without a published point. */
  coordinates: [number, number] | null;
  geo: KbGeo | null;
  graph: KbGraphLink;
  /** id of the settlement record this object is in or nearest to, if derived. */
  near_place_id?: string;
  flags: KbFlags;
  fields: Partial<Record<KbFieldName, KbField>>;
  sources: KbSource[];
  /** Raw OSM tags kept for provenance (only the ones the build used). */
  osm?: { ref: string; tags: Record<string, string> };
}

export interface KbRef {
  place_id: string;
  field: KbFieldName;
}

const KB_REF_RE = /^kb:place:([a-z0-9-]+)#([a-z_]+)$/;
export const KB_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function formatKbRef(placeId: string, field: KbFieldName): string {
  return `kb:place:${placeId}#${field}`;
}

export function parseKbRef(ref: string): KbRef | null {
  const m = KB_REF_RE.exec(ref);
  if (!m) return null;
  const field = m[2] as KbFieldName;
  if (!(KB_FIELD_NAMES as readonly string[]).includes(field)) return null;
  return { place_id: m[1] as string, field };
}

/** Resolves a citation against a loaded KB. null == the link does not open. */
export function resolveKbRef(
  ref: string,
  places: ReadonlyMap<string, KbPlace>,
): { place: KbPlace; name: KbFieldName; field: KbField } | null {
  const parsed = parseKbRef(ref);
  if (!parsed) return null;
  const place = places.get(parsed.place_id);
  const field = place?.fields[parsed.field];
  if (!place || !field) return null;
  return { place, name: parsed.field, field };
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function checkLocalized(errors: string[], where: string, text: unknown, meta: unknown): void {
  for (const lang of KB_LANGS) {
    const t = isRecord(text) ? text[lang] : undefined;
    if (typeof t !== 'string' || t.trim() === '') errors.push(`${where}: missing ${lang} text`);
    const m = isRecord(meta) ? meta[lang] : undefined;
    if (!isRecord(m)) {
      errors.push(`${where}: missing ${lang} i18n meta`);
      continue;
    }
    if (!(KB_TEXT_ORIGINS as readonly unknown[]).includes(m['origin'])) errors.push(`${where}: bad ${lang} origin`);
    if (!(KB_TEXT_STATUSES as readonly unknown[]).includes(m['status'])) errors.push(`${where}: bad ${lang} status`);
  }
}

/** Returns human-readable problems; empty array == valid. */
export function validateKbPlace(input: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(input)) return ['record is not an object'];
  const p = input as unknown as KbPlace;
  const id = typeof p.id === 'string' ? p.id : '<no id>';
  if (typeof p.id !== 'string' || !KB_ID_RE.test(p.id)) errors.push(`${id}: bad id`);
  if (!(KB_PLACE_TYPES as readonly unknown[]).includes(p.type)) errors.push(`${id}: bad type`);
  checkLocalized(errors, `${id}.names`, p.names, p.names_i18n);
  if (!Array.isArray(p.aliases) || p.aliases.some((a) => typeof a !== 'string' || a.trim() === '')) {
    errors.push(`${id}: aliases must be non-empty strings`);
  }
  if (p.coordinates === null) {
    if (p.type !== 'zone' && p.type !== 'organization') errors.push(`${id}: coordinates required for ${p.type}`);
    if (p.geo !== null) errors.push(`${id}: geo must be null without coordinates`);
  } else {
    const c = p.coordinates;
    const ok = Array.isArray(c) && c.length === 2 && c.every((x) => typeof x === 'number' && Number.isFinite(x));
    if (!ok) errors.push(`${id}: coordinates must be [lon, lat]`);
    else if (c[0] < 46 || c[0] > 88 || c[1] < 40 || c[1] > 56) errors.push(`${id}: coordinates outside Kazakhstan bbox`);
    if (!p.geo) errors.push(`${id}: geo provenance required`);
  }
  if (!isRecord(p.graph)) errors.push(`${id}: graph link object required`);

  const sourceIds = new Map<string, KbSource>();
  if (!Array.isArray(p.sources) || p.sources.length === 0) errors.push(`${id}: at least one source required`);
  else {
    for (const s of p.sources) {
      if (sourceIds.has(s.id)) errors.push(`${id}: duplicate source id ${s.id}`);
      sourceIds.set(s.id, s);
      if (!(KB_SOURCE_KINDS as readonly unknown[]).includes(s.kind)) errors.push(`${id}: source ${s.id} bad kind`);
      if (typeof s.url !== 'string' || !/^https?:\/\//.test(s.url)) errors.push(`${id}: source ${s.id} needs url`);
      if (typeof s.accessed_at !== 'string' || !DATE_RE.test(s.accessed_at)) {
        errors.push(`${id}: source ${s.id} needs accessed_at YYYY-MM-DD`);
      }
    }
  }
  if (p.geo && !sourceIds.has(p.geo.source_id)) errors.push(`${id}: geo.source_id unknown`);

  if (!isRecord(p.fields)) errors.push(`${id}: fields object required`);
  else {
    for (const [name, field] of Object.entries(p.fields)) {
      const where = `${id}#${name}`;
      if (!(KB_FIELD_NAMES as readonly string[]).includes(name)) errors.push(`${where}: unknown field name`);
      if (!field) {
        errors.push(`${where}: absent fields must be omitted, not null`);
        continue;
      }
      checkLocalized(errors, where, field.text, field.i18n);
      if (field.basis !== 'stated' && field.basis !== 'inferred') errors.push(`${where}: bad basis`);
      if (field.basis === 'inferred' && !field.method) errors.push(`${where}: inferred field needs method`);
      if (field.scope !== undefined && field.scope !== 'site' && field.scope !== 'general') errors.push(`${where}: bad scope`);
      if (!Array.isArray(field.source_ids) || field.source_ids.length === 0) errors.push(`${where}: no source_ids`);
      else {
        for (const sid of field.source_ids) if (!sourceIds.has(sid)) errors.push(`${where}: unknown source ${sid}`);
        for (const quote of field.quotes ?? []) {
          if (!field.source_ids.includes(quote.source_id) || !quote.text?.trim()) errors.push(`${where}: bad quote`);
        }
        if (name === 'rules' || name === 'contacts') {
          const strong = field.source_ids.some((sid) => {
            const k = sourceIds.get(sid)?.kind;
            return k === 'official' || k === 'unesco' || k === 'law';
          });
          if (!strong) errors.push(`${where}: needs an official, UNESCO or legal source`);
        }
      }
    }
  }
  const u = p.flags?.unesco;
  if (!isRecord(p.flags)) errors.push(`${id}: flags required`);
  else if (u) {
    if (u.status === 'world_heritage' && !u.decision) errors.push(`${id}: inscribed property needs decision number`);
    if (u.status === 'tentative_list' && u.decision) errors.push(`${id}: tentative list has no decision`);
    if (!/^https:\/\/whc\.unesco\.org\//.test(u.url)) errors.push(`${id}: unesco url must be on whc.unesco.org`);
  }
  return errors;
}

/** Validates a whole KB: per-record checks, unique ids, near_place_id targets. */
export function validateKb(places: readonly KbPlace[]): string[] {
  const errors: string[] = [];
  const ids = new Set<string>();
  for (const p of places) {
    errors.push(...validateKbPlace(p));
    if (ids.has(p.id)) errors.push(`${p.id}: duplicate id`);
    ids.add(p.id);
  }
  for (const p of places) {
    if (p.near_place_id && !ids.has(p.near_place_id)) errors.push(`${p.id}: near_place_id unknown`);
  }
  return errors;
}
