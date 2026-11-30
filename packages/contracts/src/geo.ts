// Owner: DATA-GEO (S5a). Source geometries use GeoJSON longitude, latitude order.
export type GeoStatus = 'observed' | 'inferred' | 'unknown';
export type GeoConfidence = 'high' | 'medium' | 'low';

interface GeoEvidenceSource {
  source: string;
  method: string;
}

/** An observation records what the source says, with the source's limitations. */
export type GeoEvidence<T> = GeoEvidenceSource & (
  | { value: T; confidence: GeoConfidence; status: 'observed' | 'inferred' }
  | { value: null; confidence: null; status: 'unknown' }
);

export type GeoSurface = 'asphalt' | 'gravel' | 'dirt' | 'offroad';
export type GeoSurfaceSource =
  | 'osm_surface'
  | 'osm_tracktype'
  | 'osm_smoothness'
  | 'highway_default'
  | 'unmapped';

export interface GeoEdgeProvenance {
  length_km: GeoEvidence<number>;
  direction: GeoEvidence<'forward' | 'reverse' | 'both'>;
  access: GeoEvidence<'public'>;
  surface: GeoEvidence<GeoSurface>;
  offroad: GeoEvidence<boolean>;
  requires_4wd: GeoEvidence<boolean>;
  high_clearance: GeoEvidence<boolean>;
  coverage: GeoEvidence<'likely_covered' | 'outside_model'>;
  no_coverage: GeoEvidence<boolean>;
  sor: GeoEvidence<boolean>;
  cliff_distance_m: GeoEvidence<number>;
  restricted: GeoEvidence<boolean>;
  permit_required: GeoEvidence<boolean>;
  open_terrain: GeoEvidence<boolean>;
  assumed_speed_kmh: GeoEvidence<number>;
}

/**
 * Published roads.geojson stores identical provenance records once, in the top-level
 * `provenance_profiles` array. An edge refers to its profile with `provenance_ref`.
 * The value of an attribute is the edge property of the same name (null when the status
 * is 'unknown'); direction, access and coverage have no property, so the profile holds it.
 * Reference expansion: tools/data/geo/compact.py `expand_provenance`.
 */
export type GeoProvenanceProfile = {
  [K in keyof GeoEdgeProvenance]: GeoEvidenceSource & {
    value?: unknown;
    confidence: GeoConfidence | null;
    status: GeoStatus;
  };
};

/**
 * Some top-level flags are boolean competition projections. Provenance retains
 * the actual tri-state, including unknown 4WD, coverage, sor and permit status.
 */
export interface GeoEdgeExtensions {
  osm_way_id: number;
  highway: string;
  surface_src: GeoSurfaceSource;
  surface_conf: GeoConfidence | null;
  /** Omitted from the published edge when null. */
  high_clearance?: boolean | null;
  /** Omitted from the published edge when null (unknown). */
  permit_required?: boolean | null;
  /** Whole metres to the nearest mapped cliff / earth bank line. */
  cliff_distance_m: number | null;
  assumed_speed_kmh: number | null;
  /** Omitted when empty. */
  sor_ids?: string[];
  /** Omitted when empty. */
  restricted_zone_ids?: string[];
  /** Index into the collection's `provenance_profiles`. */
  provenance_ref: number;
}

export interface GeoRoadGraphMembers {
  provenance_profiles: GeoProvenanceProfile[];
}

export type GeoPosition = [longitude: number, latitude: number];
export interface GeoPoint { type: 'Point'; coordinates: GeoPosition }
export interface GeoLineString { type: 'LineString'; coordinates: GeoPosition[] }
export interface GeoPolygon { type: 'Polygon'; coordinates: GeoPosition[][] }
export interface GeoMultiPolygon { type: 'MultiPolygon'; coordinates: GeoPosition[][][] }

export interface GeoFeature<G, P> {
  type: 'Feature';
  id: string;
  geometry: G;
  properties: P;
}

export interface GeoFeatureCollection<F> {
  type: 'FeatureCollection';
  features: F[];
  attribution: string;
  license: string;
}

export interface GeoLayerProperties {
  source: string;
  method: string;
  confidence: GeoConfidence;
  status: 'observed' | 'inferred';
}

export interface GeoOsmSource {
  osm_type: 'node' | 'way' | 'relation';
  osm_id: number;
  osm_url: string;
  snapshot_at: string;
}

export interface GeoSorProperties extends GeoLayerProperties, Partial<GeoOsmSource> {
  name: string | null;
}

export interface GeoCoverageProperties extends GeoLayerProperties {
  model: 'settlement_buffer' | 'opencellid_buffer' | 'osm_tower' | 'reported_place_vicinity';
  radius_m: number;
}

export interface GeoCliffProperties extends GeoLayerProperties, GeoOsmSource {
  kind: 'cliff' | 'earth_bank';
}

export interface GeoRestrictedProperties extends GeoLayerProperties, Partial<GeoOsmSource> {
  kind: 'protected_area' | 'military' | 'access_restricted';
  name: string | null;
  permit_required: GeoEvidence<boolean>;
}

export type GeoSorLayer = GeoFeatureCollection<GeoFeature<GeoPolygon | GeoMultiPolygon, GeoSorProperties>>;
export type GeoCoverageLayer = GeoFeatureCollection<GeoFeature<GeoPolygon | GeoMultiPolygon, GeoCoverageProperties>>;
export type GeoCliffLayer = GeoFeatureCollection<GeoFeature<GeoLineString, GeoCliffProperties>>;
export type GeoRestrictedLayer = GeoFeatureCollection<GeoFeature<GeoPolygon | GeoMultiPolygon, GeoRestrictedProperties>>;

export type GeoPoiKind = 'fuel' | 'settlements' | 'water' | 'medical' | 'sacred';
export interface GeoPoiProperties extends GeoLayerProperties, GeoOsmSource {
  kind: GeoPoiKind;
  name: string | null;
  tags: Record<string, string>;
}
export type GeoPoiLayer = GeoFeatureCollection<GeoFeature<GeoPoint, GeoPoiProperties>>;
