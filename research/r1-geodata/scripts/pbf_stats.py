"""Research-only stats over a Geofabrik PBF, restricted to Mangystau (OSM rel 215686).
usage: python -I pbf_stats.py <pbf> <out_json>
"""
import sys, json, collections
import osmium
from shapely import wkb as swkb
from shapely.geometry import Point
from shapely.prepared import prep

pbf, out = sys.argv[1], sys.argv[2]
REL_ID = 215686

# ---- pass 1: boundary polygon
poly = None
fab = osmium.geom.WKBFactory()
for o in osmium.FileProcessor(pbf).with_areas(osmium.filter.TagFilter(('admin_level', '4'))).with_filter(osmium.filter.EntityFilter(osmium.osm.AREA)):
    if o.from_way():
        continue
    if o.orig_id() == REL_ID:
        poly = swkb.loads(fab.create_multipolygon(o), hex=True)
        break
assert poly is not None, "boundary not found"
P = prep(poly)
print("boundary bounds", poly.bounds, file=sys.stderr)

km = collections.Counter(); cnt = collections.Counter()
surf_km = collections.Counter(); tt_km = collections.Counter(); smooth_km = collections.Counter()
track_surf_km = collections.Counter(); track_tt_km = collections.Counter()
combo_km = collections.Counter()
feat = collections.Counter(); feat_km = collections.Counter()
emergency = collections.Counter(); wetland = collections.Counter(); comm = collections.Counter()
fuel = []; names = collections.Counter()
import re
NAME_RE = re.compile(r"Бозжыр|Бозжир|Боржыр|Bozzhyr|Bozjyr|Bozzhir|Boszhir|Тұзба|Тузба|Tuzba|Бекет|Beket|Шақпақ|Шакпак|Shakpak|Shaqpaq|Шопан|Shopan|Қараман|Караман|Karaman|Сұлтан.?[ЕЭ]пе|Султан.?[ЕЭ]пе|Sultan.?Epe|Қарақия|Каракия|Карагие|Карагия|Karagiye|Karakiya|Қарынжарық|Карынжарык|Karynzharyk|Шерқала|Шеркала|Sherkala|Торыш|Torysh|Үстірт|Устюрт|Ustyurt|Ustirt|Айрақты|Айракты|Airakty|Жығылған|Жыгылган|Zhygylgan|Түпқараған|Тупкараган|Масат|Сенек|Senek|Шетпе|Shetpe|Бейнеу|Beyneu|Жаңаөзен|Жанаозен|Zhanaozen", re.I)
named = []
def chk(o, lon=None, lat=None):
    t = o.tags
    for k in ('name', 'name:en', 'name:kk', 'name:ru'):
        v = t.get(k)
        if v and NAME_RE.search(v):
            named.append({'osm': o.type_str() + str(o.id), 'name': t.get('name'), 'name:en': t.get('name:en'), 'name:kk': t.get('name:kk'), 'name:ru': t.get('name:ru'),
                          'tags': {kk: t[kk] for kk in ('place','amenity','historic','tourism','natural','religion','boundary','leisure','protect_class','wikidata','wikipedia','highway','landuse','heritage','website','phone','opening_hours') if kk in t},
                          'lon': lon, 'lat': lat})
            return
MAJOR = {'motorway','trunk','primary','secondary','tertiary','unclassified','track','service','residential','living_street','path','road','motorway_link','trunk_link','primary_link','secondary_link','tertiary_link'}

BX = poly.bounds
def inside(lon, lat):
    if lon < BX[0] or lon > BX[2] or lat < BX[1] or lat > BX[3]:
        return False
    return P.contains(Point(lon, lat))

for o in osmium.FileProcessor(pbf).with_locations():
    t = o.tags
    if o.is_node():
        if len(t) == 0 or not o.location.valid() or not inside(o.location.lon, o.location.lat):
            continue
        chk(o, o.location.lon, o.location.lat)
        if 'emergency' in t: emergency[t['emergency']] += 1
        if t.get('amenity') == 'fuel': fuel.append({'id': 'n%d' % o.id, 'name': t.get('name'), 'brand': t.get('brand'), 'opening_hours': t.get('opening_hours'), 'lon': o.location.lon, 'lat': o.location.lat})
        if t.get('man_made') in ('mast', 'tower', 'communications_tower') and (t.get('tower:type') == 'communication' or 'communication:mobile_phone' in t or t.get('man_made') == 'communications_tower'):
            comm[t.get('man_made') + '/' + t.get('tower:type', '')] += 1
        continue
    if o.is_relation():
        chk(o)
        continue
    if not o.is_way():
        continue
    if len(t) == 0:
        continue
    nodes = o.nodes
    try:
        mid = nodes[len(nodes) // 2].location
        if not mid.valid() or not inside(mid.lon, mid.lat):
            continue
        L = osmium.geom.haversine_distance(nodes) / 1000.0
    except Exception:
        continue
    if 'highway' not in t: chk(o, mid.lon, mid.lat)
    hw = t.get('highway')
    if hw:
        k = hw if hw in MAJOR else 'other'
        km[k] += L; cnt[k] += 1
        s = t.get('surface', '<none>'); tt = t.get('tracktype', '<none>'); sm = t.get('smoothness', '<none>')
        surf_km[s] += L; tt_km[tt] += L; smooth_km[sm] += L
        if hw == 'track':
            track_surf_km[s] += L; track_tt_km[tt] += L
        combo_km['%s|surface=%s' % (hw if hw in MAJOR else 'other', 'yes' if s != '<none>' else 'no')] += L
        if '4wd_only' in t: feat['4wd_only=' + t['4wd_only']] += 1
    if t.get('natural') == 'cliff': feat['cliff_ways'] += 1; feat_km['cliff'] += L
    if t.get('natural') == 'ridge': feat_km['ridge'] += L
    if t.get('natural') == 'wetland': wetland[t.get('wetland', '<none>')] += 1
    if t.get('man_made') == 'embankment': feat_km['embankment'] += L
    if t.get('barrier') in ('fence', 'wall', 'border_control'): feat['barrier=' + t['barrier']] += 1
    if t.get('amenity') == 'fuel': fuel.append({'id': 'w%d' % o.id, 'name': t.get('name'), 'brand': t.get('brand'), 'lon': mid.lon, 'lat': mid.lat})

r = lambda c: {k: round(v, 1) for k, v in c.most_common()}
json.dump({'boundary_bounds': poly.bounds, 'highway_km': r(km), 'highway_count': dict(cnt.most_common()),
           'surface_km_all_highways': r(surf_km), 'tracktype_km_all': r(tt_km), 'smoothness_km_all': r(smooth_km),
           'track_surface_km': r(track_surf_km), 'track_tracktype_km': r(track_tt_km), 'hw_surface_tagged_km': r(combo_km),
           'features': dict(feat), 'feature_km': r(feat_km), 'emergency_nodes': dict(emergency.most_common()),
           'wetland_types_ways': dict(wetland), 'comm_towers_nodes': dict(comm), 'fuel': fuel, 'named': named},
          open(out, 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
print("done", file=sys.stderr)
