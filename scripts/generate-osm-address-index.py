#!/usr/bin/env python3
"""Derive a bounded, reproducible building-address index from a verified OSM PBF.
Data: © OpenStreetMap contributors, ODbL 1.0. Dependencies: osmium, shapely.
Only tagged building/house addresses and positively identified settlements.
No customer data, POI names, or inferred house numbers. No network requests.
"""
import argparse, collections, hashlib, json, math, re, unicodedata
from pathlib import Path
import osmium
import shapely.wkb
from shapely.geometry import Point

p=argparse.ArgumentParser()
p.add_argument('pbf',type=Path)
p.add_argument('--source',required=True)
p.add_argument('--snapshot',required=True)
p.add_argument('--md5',required=True)
p.add_argument('--out',type=Path,required=True)
a=p.parse_args()
raw=a.pbf.read_bytes()
actual=hashlib.md5(raw).hexdigest()
if actual!=a.md5.lower(): raise SystemExit('PBF checksum mismatch')
sha=hashlib.sha256(raw).hexdigest()
del raw
cx,cy=34.5514,49.5883
places=[]; addresses=[]; relation_candidates=[]; memberships=collections.defaultdict(set); relations={}; road_tags={}; factory=osmium.geom.WKBFactory()
def clean(v): return ' '.join(str(v or '').split())
def norm(v): return unicodedata.normalize('NFKC',clean(v)).casefold().replace('’',"'").replace('ʼ',"'")
def area(x,y): return 34.2<x<34.9 and 49.35<y<49.8
def near(x,y): return math.hypot((x-cx)*72.4,(y-cy)*111.2)<=20
def address(tags,x,y,kind,id,primary=True):
    # addr:place can be a street substitute; require street + house and use
    # addr:city or a named settlement polygon, never addr:place alone.
    street,house=clean(tags.get('addr:street')),clean(tags.get('addr:housenumber'))
    if not street or not re.fullmatch(r'\d{1,5}(?:[A-Za-zА-Яа-яІіЇїЄєҐґ]|-[A-Za-zА-Яа-яІіЇїЄєҐґ]|[/-]\d{1,5}[A-Za-zА-Яа-яІіЇїЄєҐґ]?)?',house): return
    if len(street)>100 or any(ch in street for ch in ';@+'): return
    addresses.append((clean(tags.get('addr:city')),street,house,x,y,kind,int(id),primary))
# relation-only addresses: same public source, never a guessed or private point.
STREET_TYPES={'вулиця':'street','вул':'street','улица':'street','ул':'street','провулок':'lane','пров':'lane','переулок':'lane','пер':'lane','проспект':'avenue','просп':'avenue','бульвар':'boulevard','бул':'boulevard','площа':'square','майдан':'square','шосе':'highway','набережна':'embankment','узвіз':'descent','алея':'alley'}
def street_identity(value):
    tokens=re.sub(r'[^\w]+',' ',norm(value)).split()
    types={STREET_TYPES[t] for t in tokens if t in STREET_TYPES}
    name=' '.join(t for t in tokens if t not in STREET_TYPES)
    return name,tuple(sorted(types))
def strict_relation_identity(name,roads):
    identity=street_identity(name)
    if not identity[0] or len(identity[1])!=1 or not roads or re.fullmatch(r'(?:unknown|unnamed|null|undefined|невідома|невідомо|без назви|безіменна|не визначено)',identity[0]):return False
    canonical=0
    for road in roads:
        if not road or not road.get('highway'):return False
        street=road.get('name')
        if not street:
            if not road['highway'].endswith('_link'):return False
        elif street_identity(street)!=identity:return False
        elif not road['highway'].endswith('_link'):canonical+=1
    return canonical>0
def relation_house_allowed(relation_ids,role_count,house,street,city,place,relation_city,relation_street):
    if len(relation_ids)!=1 or role_count!=1 or not place:return False
    if not re.fullmatch(r'[1-9]\d{0,4}(?:[A-Za-zА-Яа-яІіЇїЄєҐґ]|-[A-Za-zА-Яа-яІіЇїЄєҐґ]|[/-][1-9]\d{0,4}[A-Za-zА-Яа-яІіЇїЄєҐґ]?)?',house):return False
    return (not street or street_identity(street)==street_identity(relation_street)) and (not city or norm(city)==norm(place)) and (not relation_city or norm(relation_city)==norm(place))
class RelationReader(osmium.SimpleHandler):
    def relation(self,o):
        if o.tags.get('type')!='associatedStreet':return
        roles=collections.defaultdict(list)
        for m in o.members:roles[m.type,m.ref].append(m.role)
        houses={key:len(value) if value==['house'] else 0 for key,value in roles.items() if 'house' in value}
        # Competing address roles in another relation are contrary evidence,
        # even when that relation cannot independently verify an address.
        for key,value in roles.items():
            if any(role in ('house','address','building','') for role in value):memberships[key].add(o.id)
        roads=[(m.type,m.ref) for m in o.members if m.role=='street']
        # A repeated street member isn't extra evidence; any non-way road fails.
        relations[o.id]={'name':clean(o.tags.get('name')),'city':clean(o.tags.get('addr:city')),'houses':houses,'roads':roads}
RelationReader().apply_file(str(a.pbf))
road_ids={ref for rel in relations.values() for ref in rel['roads'] if ref[0]=='w'}
class Reader(osmium.SimpleHandler):
    def way(self,o):
        if ('w',o.id) in road_ids:
            road_tags['w',o.id]={'name':clean(o.tags.get('name')),'highway':clean(o.tags.get('highway'))}
    def node(self,n):
        if not n.location.valid():return
        x,y=n.location.lon,n.location.lat
        # A standalone OSM address point carries an explicit street and house.
        # It is a secondary source only; never replace an existing building.
        if area(x,y) and n.tags.get('addr:street') and n.tags.get('addr:housenumber') and not n.tags.get('addr:interpolation'):
            primary=bool(n.tags.get('building') or n.tags.get('place')=='house')
            address(n.tags,x,y,'n',n.id,primary)
    def area(self,o):
        tags=o.tags
        place,name=tags.get('place'),clean(tags.get('name'))
        isplace=place in ('city','town','village','hamlet') and bool(name)
        isbuilding=bool(tags.get('building') and tags.get('addr:street') and tags.get('addr:housenumber'))
        relation_key=('w' if o.from_way() else 'r',o.orig_id())
        relation_only=bool(tags.get('building') and tags.get('building') not in ('no','false','0') and tags.get('addr:housenumber') and not tags.get('addr:street') and not tags.get('addr:place') and not tags.get('addr:interpolation') and relation_key in memberships)
        if not isplace and not isbuilding and not relation_only:return
        try:
            g=shapely.wkb.loads(factory.create_multipolygon(o),hex=True)
            if not g.is_valid or g.is_empty:return
            x,y=g.representative_point().coords[0]
            if not area(x,y):return
            if isplace:places.append((name,g))
            if isbuilding:address(tags,x,y,'w' if o.from_way() else 'r',o.orig_id())
            if relation_only:relation_candidates.append((relation_key,clean(tags.get('addr:city')),clean(tags.get('addr:street')),clean(tags.get('addr:housenumber')),x,y))
        except (RuntimeError,ValueError):return
Reader().apply_file(str(a.pbf),locations=True,idx='flex_mem')
data=[]; secondary=[]; stats=collections.Counter()
for city,street,house,x,y,kind,id,primary in addresses:
    if not near(x,y):continue
    pt=Point(x,y)
    hits=sorted(((name,g) for name,g in places if g.covers(pt)),key=lambda item:item[1].area)
    if hits:
        # If two different settlement polygons only overlap, do not guess.
        smaller=hits[0][1]
        if any(norm(n)!=norm(hits[0][0]) and not g.covers(smaller) for n,g in hits[1:]):
            stats['overlap']+=1;continue
        if city and norm(city)!=norm(hits[0][0]):
            stats['explicit_conflict']+=1;continue
        city=hits[0][0]
    if not city:
        stats['no_settlement']+=1;continue
    if not re.fullmatch(r"[\w ’ʼ'\-]{2,80}",city,re.UNICODE):continue
    (data if primary else secondary).append([city,street,house,round(y,7),round(x,7),kind+str(id)])
# Address-only points supplement uncovered keys, never introduce contradictory
# duplicates for an already indexed building at the SAME explicit street type.
# Unknown types remain a separate identity: neither an untyped building nor an
# untyped point proves which named street/lane it belongs to. Multiple distinct
# secondary points for the same key remain ambiguous at runtime.
def address_key(row):
    tokens=re.sub(r'[^\w]+',' ',norm(row[1])).split()
    street_types={'вулиця':'street','вул':'street','улица':'street','ул':'street',
                  'провулок':'lane','пров':'lane','переулок':'lane','пер':'lane',
                  'проспект':'avenue','просп':'avenue','бульвар':'boulevard','бул':'boulevard',
                  'площа':'square','майдан':'square','шосе':'highway','набережна':'embankment',
                  'узвіз':'descent','алея':'alley'}
    types=tuple(sorted({street_types[t] for t in tokens if t in street_types}))
    name=' '.join(t for t in tokens if t not in street_types)
    house=re.sub(r'(?<=\d)-(?=[а-яіїєґa-z]$)','',norm(row[2])).translate(str.maketrans('aceiopxbhkmt','асеіорхвнкмт'))
    return norm(row[0]),name,types,house

# Require named settlement polygon even when a relation or building has an
# explicit addr:city. Resolve no competing membership, role or coordinates.
valid_relation_rows=[]
for key,city,street,house,x,y in relation_candidates:
    if not near(x,y):continue
    rel_ids=memberships[key]
    if len(rel_ids)!=1:stats['relation_competing_membership']+=1;continue
    rid=next(iter(rel_ids));rel=relations[rid]
    if not strict_relation_identity(rel['name'],[road_tags.get(r) for r in rel['roads']]):stats['relation_street_unproven']+=1;continue
    pt=Point(x,y);hits=sorted(((name,g) for name,g in places if g.covers(pt)),key=lambda item:item[1].area)
    if not hits:stats['relation_no_settlement_polygon']+=1;continue
    place,smaller=hits[0]
    if any(norm(n)!=norm(place) and not g.covers(smaller) for n,g in hits[1:]):stats['relation_settlement_overlap']+=1;continue
    if not relation_house_allowed(rel_ids,rel['houses'].get(key,0),house,street,city,place,rel['city'],rel['name']):stats['relation_house_unproven']+=1;continue
    row=[place,rel['name'],house,round(y,7),round(x,7),key[0]+str(key[1])]
    valid_relation_rows.append((row,rid))
def merge_relation_rows(data,secondary,candidates,stats):
    occupied={address_key(row) for row in data+secondary}
    groups=collections.defaultdict(list)
    for row,rid in candidates:groups[address_key(row)].append((row,rid))
    evidence={}
    for key,group in groups.items():
        # Existing direct evidence wins; ambiguous new records cannot be
        # promoted even if their geometries happen to share a coordinate.
        if key in occupied:stats['relation_covered_direct']+=len(group);continue
        distinct={(tuple(row),rid) for row,rid in group}
        if len(distinct)!=1:stats['relation_ambiguous']+=len(group);continue
        row,rid=group[0]
        data.append(row);evidence[row[5]]=rid
        stats['new_relation_building']+=1
    return evidence
relation_evidence=merge_relation_rows(data,secondary,valid_relation_rows,stats)
def merge_secondary(data,secondary,stats):
    primary_keys={address_key(row) for row in data}
    for row in secondary:
        if address_key(row) in primary_keys:stats['covered_secondary']+=1
        else:data.append(row);stats['new_address_point']+=1

merge_secondary(data,secondary,stats)
data.sort(key=lambda r:(norm(r[0]),norm(r[1]),norm(r[2]),r[3],r[4],r[5]))
doc={'schema':1,'attribution':'© OpenStreetMap contributors','license':'https://opendatacommons.org/licenses/odbl/1-0/','copyright':'https://www.openstreetmap.org/copyright','source':a.source,'snapshot':a.snapshot,'pbfMd5':actual,'pbfSha256':sha,'center':[cy,cx],'radiusKm':20,'rows':data,'associatedStreetEvidence':relation_evidence}
a.out.write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
print(json.dumps({'rows':len(data),'exclusions':stats,'settlements':collections.Counter(r[0] for r in data).most_common(12)},ensure_ascii=False))
