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
places=[]; addresses=[]; factory=osmium.geom.WKBFactory()
def clean(v): return ' '.join(str(v or '').split())
def norm(v): return unicodedata.normalize('NFKC',clean(v)).casefold().replace('’',"'").replace('ʼ',"'")
def area(x,y): return 34.2<x<34.9 and 49.35<y<49.8
def near(x,y): return math.hypot((x-cx)*72.4,(y-cy)*111.2)<=20
def address(tags,x,y,kind,id):
    # addr:place can be a street substitute; require street + house and use
    # addr:city or a named settlement polygon, never addr:place alone.
    street,house=clean(tags.get('addr:street')),clean(tags.get('addr:housenumber'))
    if not street or not re.fullmatch(r'\d{1,5}(?:[A-Za-zА-Яа-яІіЇїЄєҐґ]|-[A-Za-zА-Яа-яІіЇїЄєҐґ]|[/-]\d{1,5}[A-Za-zА-Яа-яІіЇїЄєҐґ]?)?',house): return
    if len(street)>100 or any(ch in street for ch in ';@+'): return
    addresses.append((clean(tags.get('addr:city')),street,house,x,y,kind,int(id)))
class Reader(osmium.SimpleHandler):
    def node(self,n):
        if not n.location.valid():return
        x,y=n.location.lon,n.location.lat
        if area(x,y) and (n.tags.get('building') or n.tags.get('place')=='house'):
            address(n.tags,x,y,'n',n.id)
    def area(self,o):
        tags=o.tags
        place,name=tags.get('place'),clean(tags.get('name'))
        isplace=place in ('city','town','village','hamlet') and bool(name)
        isbuilding=bool(tags.get('building') and tags.get('addr:street') and tags.get('addr:housenumber'))
        if not isplace and not isbuilding:return
        try:
            g=shapely.wkb.loads(factory.create_multipolygon(o),hex=True)
            if not g.is_valid or g.is_empty:return
            x,y=g.representative_point().coords[0]
            if not area(x,y):return
            if isplace:places.append((name,g))
            if isbuilding:address(tags,x,y,'w' if o.from_way() else 'r',o.orig_id())
        except (RuntimeError,ValueError):return
Reader().apply_file(str(a.pbf),locations=True,idx='flex_mem')
data=[]; stats=collections.Counter()
for city,street,house,x,y,kind,id in addresses:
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
    data.append([city,street,house,round(y,7),round(x,7),kind+str(id)])
data.sort(key=lambda r:(norm(r[0]),norm(r[1]),norm(r[2]),r[3],r[4],r[5]))
doc={'schema':1,'attribution':'© OpenStreetMap contributors','license':'https://opendatacommons.org/licenses/odbl/1-0/','copyright':'https://www.openstreetmap.org/copyright','source':a.source,'snapshot':a.snapshot,'pbfMd5':actual,'pbfSha256':sha,'center':[cy,cx],'radiusKm':20,'rows':data}
a.out.write_text(json.dumps(doc,ensure_ascii=False,separators=(',',':'))+'\n',encoding='utf-8')
print(json.dumps({'rows':len(data),'exclusions':stats,'settlements':collections.Counter(r[0] for r in data).most_common(12)},ensure_ascii=False))
