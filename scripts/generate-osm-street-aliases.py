#!/usr/bin/env python3
"""Append evidence-backed OSM old_name aliases to the exact public building index.

Same PBF snapshot as the route cache. No network or customer data. A rename is
only supported by named highway geometry wholly inside one indexed settlement
polygon; conflicting named roads, old names, street types and localities are
not collapsed. Does not alter building rows, geometry, route or historical data.
"""
import argparse, collections, hashlib, json, math, re, unicodedata
from pathlib import Path
import osmium
import shapely.wkb
from shapely.geometry import LineString
from shapely.strtree import STRtree

TYPES={'вулиця':'street','вул':'street','улица':'street','ул':'street','провулок':'lane','пров':'lane','переулок':'lane','пер':'lane','проспект':'avenue','просп':'avenue','бульвар':'boulevard','бул':'boulevard','площа':'square','майдан':'square','шосе':'highway','набережна':'embankment','узвіз':'descent','алея':'alley'}
def norm(v):
    return ' '.join(re.sub(r'[^\w]+',' ',unicodedata.normalize('NFKC',str(v or '')).lower().replace('’','').replace("'",'').replace('ʼ','').replace('`','')).split())
def identity(v):
    tokens=norm(v).split()
    typed=[TYPES[t] for t in tokens if t in TYPES]
    if len(typed)>1:return None
    name=' '.join(t for t in tokens if t not in TYPES)
    return (name,typed[0] if typed else '') if name and re.search(r'[а-яіїєґa-z]',name,re.I) else None

p=argparse.ArgumentParser()
p.add_argument('pbf',type=Path);p.add_argument('base_index',type=Path);p.add_argument('out',type=Path)
a=p.parse_args()
base=json.loads(a.base_index.read_text())
if hashlib.sha256(a.pbf.read_bytes()).hexdigest()!=base['pbfSha256']:raise SystemExit('PBF SHA mismatch')
indexed=collections.defaultdict(set)
names={norm(r[0]):r[0] for r in base['rows']}
for row in base['rows']:
    k=identity(row[1])
    if k:indexed[norm(row[0])].add(k)

factory=osmium.geom.WKBFactory()
places=[]
class Places(osmium.SimpleHandler):
    def area(self,o):
        if o.tags.get('place') not in ('city','town','village','hamlet'):return
        name=' '.join(str(o.tags.get('name') or '').split())
        if norm(name) not in names:return
        try:
            g=shapely.wkb.loads(factory.create_multipolygon(o),hex=True)
            if g.is_valid and not g.is_empty:places.append((norm(name),('w' if o.from_way() else 'r')+str(o.orig_id()),g))
        except (RuntimeError,ValueError):return
Places().apply_file(str(a.pbf),locations=True,idx='flex_mem')
tree=STRtree([q[2] for q in places])
current=collections.defaultdict(set)
proven=collections.defaultdict(dict)
candidates=collections.defaultdict(set)
stats=collections.Counter()

class Roads(osmium.SimpleHandler):
    def way(self,o):
        highway=o.tags.get('highway');street=o.tags.get('name')
        if not highway or not street or highway.endswith('_link'):return
        key=identity(street)
        if not key:return
        points=[(n.lon,n.lat) for n in o.nodes if n.location.valid()]
        if len(points)<2 or len(points)!=len(o.nodes):return
        if not any(34.2<x<34.9 and 49.35<y<49.8 for x,y in points):return
        try: g=LineString(points)
        except ValueError:return
        hits=[places[int(i)] for i in tree.query(g) if places[int(i)][2].intersects(g)]
        # Include every intersecting named road in the conflict inventory. A
        # road crossing the boundary must not authorize an alias on either side.
        for town,_,_g in hits:current[town].add(key)
        # Count old-name claims on any intersecting road before proof checks.
        # A partial/cross-boundary or unindexed competing target blocks alias
        # uniqueness in that locality, even though it can never prove one.
        for town,_,_ in hits:
            for tag in ('old_name','old_name:uk'):
                for old in str(o.tags.get(tag) or '').split(';'):
                    k=identity(old)
                    if k and k[0]!=key[0]:candidates[town,k[0]].add(key)
        covers=sorted((x for x in hits if x[2].covers(g)),key=lambda x:x[2].area)
        if not covers:return
        town,pid,polygon=covers[0]
        if any(t!=town and not poly.covers(polygon) for t,_,poly in hits):stats['conflicting_polygon']+=1;return
        # Inventory all old-name targets even when target lacks a building
        # record or explicit type. Otherwise a competing unmapped street could
        # wrongly disappear and leave a false "unique" rename.
        for tag in ('old_name','old_name:uk'):
            raw=o.tags.get(tag)
            if not raw:continue
            for old in raw.split(';'):
                old=' '.join(old.split());k=identity(old)
                if not k or k[0]==key[0] or len(old)>100 or any(c in old for c in '@+;'):
                    stats['invalid_or_same_old_name']+=1;continue
                candidates[town,k[0]].add(key)
                if not key[1] or k[1] and k[1]!=key[1]:
                    stats['unproven_type']+=1;continue
                if not any(n==key[0] and (not t or t==key[1]) for n,t in indexed[town]):continue
                if any(n==key[0] and t and t!=key[1] for n,t in indexed[town]|current[town]):
                    stats['target_type_collision']+=1;continue
                ev=proven[town,k[0]].setdefault(key,{}).setdefault(old,{'current':set(),'ways':set(),'places':set(),'tags':set()})
                ev['current'].add(street);ev['ways'].add('w'+str(o.id));ev['places'].add(pid);ev['tags'].add(tag)

Roads().apply_file(str(a.pbf),locations=True,idx='flex_mem')
rows=[]
for (town,oldkey),targets in sorted(candidates.items()):
    if len(targets)!=1:stats['competing_target']+=1;continue
    target=next(iter(targets))
    if any(n==oldkey for n,t in current[town]|indexed[town]):stats['current_name_collision']+=1;continue
    if any(n==target[0] and t and t!=target[1] for n,t in indexed[town]|current[town]):stats['target_type_collision_final']+=1;continue
    proofs=proven[town,oldkey].get(target,{})
    # Every old spelling is retained only if same single current road identity.
    # All evidence is traceable to the exact PBF road/settlement objects.
    for old,ev in sorted(proofs.items()):
        current_name=sorted(ev['current'])[0]
        rows.append([names[town],old,current_name,sorted(ev['ways']),sorted(ev['places']),sorted(ev['tags'])])

base['oldStreetAliasEvidence']={'schema':1,'pbfSha256':base['pbfSha256'],'generatorSha256':hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),'rows':rows,'settlements':sorted(names.values())}
a.out.write_text(json.dumps(base,ensure_ascii=False,separators=(',',':'))+'\n')
print(json.dumps({'aliases':len(rows),'localities':collections.Counter(r[0] for r in rows),'exclusions':stats},ensure_ascii=False))
