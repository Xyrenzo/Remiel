"""Published graph form: identical provenance records are stored once.

Every edge keeps its derived values as plain properties and points to a profile with
source, method, confidence and status of each attribute. `expand_provenance` restores
the full per-edge GeoEvidence records.
"""
from shapely.geometry import LineString

from geo_common import json_text

# About 5 m of latitude. Lengths and layer attributes are computed before simplification.
SIMPLIFY_DEGREES = 0.00005
# These attributes have no top-level property, so their categorical value lives in the profile.
PROFILE_VALUES = ("direction", "access", "coverage")
# Omitted from an edge when empty; readers treat a missing value as null / [].
OPTIONAL = ("high_clearance", "permit_required", "sor_ids", "restricted_zone_ids")


class ProvenanceProfiles:
    def __init__(self):
        self.index = {}
        self.profiles = []

    def ref(self, provenance):
        profile = {
            attribute: {
                key: value for key, value in entry.items()
                if key != "value" or attribute in PROFILE_VALUES
            }
            for attribute, entry in provenance.items()
        }
        key = json_text(profile)
        if key not in self.index:
            self.index[key] = len(self.profiles)
            self.profiles.append(profile)
        return self.index[key]

    def trailer(self):
        return {"provenance_profiles": self.profiles}


def simplified(coordinates):
    if len(coordinates) <= 2:
        return coordinates
    result = list(LineString(coordinates).simplify(SIMPLIFY_DEGREES, preserve_topology=False).coords)
    # A closed loop must keep a drawable shape and its endpoints.
    return result if len(set(result)) >= 2 else coordinates


def compact_features(features, profiles):
    for edge in features:
        properties = dict(edge["properties"])
        properties["provenance_ref"] = profiles.ref(properties.pop("provenance"))
        for key in OPTIONAL:
            if properties.get(key) in (None, []):
                properties.pop(key, None)
        if properties.get("cliff_distance_m") is not None:
            properties["cliff_distance_m"] = round(properties["cliff_distance_m"])
        coordinates = [tuple(round(x, 7) for x in point) for point in edge["geometry"]["coordinates"]]
        # Simplify in a canonical direction so both directions of a segment share one shape.
        backwards = properties["id"].endswith("_r")
        if backwards:
            coordinates.reverse()
        coordinates = simplified(coordinates)
        if backwards:
            coordinates = coordinates[::-1]
        yield {
            "type": "Feature",
            "geometry": {"type": "LineString", "coordinates": coordinates},
            "properties": properties,
        }


def expand_provenance(properties, profiles):
    """Full {attribute: GeoEvidence} for a compact edge."""
    result = {}
    for attribute, entry in profiles[properties["provenance_ref"]].items():
        entry = dict(entry)
        if attribute not in PROFILE_VALUES:
            entry["value"] = None if entry["status"] == "unknown" else properties.get(attribute)
        result[attribute] = entry
    return result
