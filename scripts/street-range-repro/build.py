#!/usr/bin/env python3
"""OSM-only display street intervals. Run with verified PBF and native graph, offline.
Usage: python scripts/street-range-repro/build.py --routing-root PATH --output FILE
Requires osmium and shapely. No network except owned loopback native OSRM.
"""
import argparse, collections, hashlib, json, math, re, subprocess, time, unicodedata
import urllib.request
from pathlib import Path
from contextlib import suppress
from concurrent.futures import ThreadPoolExecutor
import osmium, shapely.wkb
from shapely.geometry import LineString, box
from shapely.ops import unary_union
from shapely.strtree import STRtree

ap=argparse.ArgumentParser();ap.add_argument('--routing-root',required=True,type=Path);ap.add_argument('--output',required=True,type=Path);ap.add_argument('--port',type=int,default=18592);a=ap.parse_args()
ROOT=Path(__file__).resolve().parents[2]
P=a.routing_root.resolve();pbf=P/'verified-graph/poltava.osm.pbf'
idx=json.loads((ROOT/'supabase/functions/vacleaner-address-v1/osm-address-index.json').read_text())
exact=json.loads((ROOT/'supabase/functions/vacleaner-address-v1/osm-route-certificates.json').read_text())['manifest']
sha=lambda b:hashlib.sha256(b).hexdigest()
def manifest_hash(files,base):
 h=hashlib.sha256()
 for f in sorted(files,key=lambda f:str(f.relative_to(base))):
  h.update(str(f.relative_to(base)).encode()+b'\0'+hashlib.sha256(f.read_bytes()).digest())
 return h.hexdigest()
assert sha(pbf.read_bytes())==idx['pbfSha256']==exact['pbfSha256']
assert manifest_hash((P/'verified-graph').glob('*.osrm.*'),P/'verified-graph')==exact['graphSha256']
assert manifest_hash([f for f in (P/'runtime/osrm/share/profiles').rglob('*') if f.is_file()],P/'runtime/osrm/share/profiles')==exact['profileSha256']
# The reviewed exact cache pins the native routed executable.
assert sha((P/'runtime/osrm/bin/osrm-routed').read_bytes())==exact['engineSha256']
ORIGIN=(34.5220309,49.5590151)
assert sha(json.dumps(ORIGIN,separators=(',',':')).encode())==exact['originSha256']
CENTER=(34.5514,49.5883)
TYPES={'вулиця':'street','вул':'street','улица':'street','ул':'street','провулок':'lane','пров':'lane','переулок':'lane','пер':'lane','проспект':'avenue','просп':'avenue','бульвар':'boulevard','бул':'boulevard','площа':'square','майдан':'square','шосе':'highway','набережна':'embankment','узвіз':'descent','алея':'alley'}
DRIVABLE={'residential','living_street','service','unclassified','tertiary','tertiary_link','secondary','secondary_link','primary','primary_link','track','road'}
def part(s):
 s=unicodedata.normalize('NFKC',str(s or '')).lower()
 s=re.sub(r"[’'ʼ`]",'',s)
 return ' '.join(re.findall(r'[^\W_]+',s,re.UNICODE))
def key(s):
 t=part(s).split();i=next((n for n,x in enumerate(t) if x in TYPES),None)
 ty=TYPES[t.pop(i)] if i is not None else ''
 return (' '.join(t),ty)
def hav(a,b):
 x,y=map(math.radians,a);u,v=map(math.radians,b)
 q=math.sin((v-y)/2)**2+math.cos(y)*math.cos(v)*math.sin((u-x)/2)**2
 return 6371*2*math.asin(min(1,math.sqrt(q)))
# Only named places represented by the existing public index, plus core
# locality labels accepted by the product. Never guess a settlement by a pin.
scope={part(r[0]) for r in idx['rows']}|{part(x) for x in ['Гора','Верхні Млини','Кротенки','Вакуленці','Гожули','Мильці','Полтава','Розсошенці','Щербані','Горбанівка','Супрунівка','Терешки','Копили','Мачухи','Тахтаулове','Сем’янівка','Затурине']}
bbox=box(34.2,49.35,34.9,49.8)
factory=osmium.geom.WKBFactory();polys=collections.defaultdict(list)
class Places(osmium.SimpleHandler):
 def area(self,o):
  n=part(o.tags.get('name'))
  if n not in scope or o.tags.get('place') not in ('city','town','village','hamlet'):return
  try:
   g=shapely.wkb.loads(factory.create_multipolygon(o),hex=True)
   if g.is_valid and not g.is_empty and bbox.covers(g.centroid) and hav(CENTER,(g.centroid.x,g.centroid.y))<=20:polys[n].append(g)
  except RuntimeError:pass
Places().apply_file(str(pbf),locations=True,idx='flex_mem')
# Multiple polygons naming the same locality are not an exact identity.
towns={k:v[0] for k,v in polys.items() if len(v)==1};assert 'полтава' in towns
# If source polygons nest, only smallest settlement owns the road. Any
# ambiguous partial overlap is cut away from both, not assigned silently.
unique={}
for k,g in towns.items():
 cut=[p for n,p in towns.items() if n!=k and p.intersects(g) and not p.covers(g)]
 v=g.difference(unary_union(cut)) if cut else g
 if v.is_valid and not v.is_empty:unique[k]=v
names=sorted(unique);areas=[unique[n] for n in names];tree=STRtree(areas)
typed=collections.defaultdict(set)
for t,s,*_ in idx['rows']:
 n,ty=key(s)
 if ty:typed[part(t),n].add(ty)

roads=collections.defaultdict(list);name_types=collections.defaultdict(set)
class Roads(osmium.SimpleHandler):
 def way(self,o):
  name=o.tags.get('name')
  if not name or not o.tags.get('highway'):return
  n,ty=key(name)
  if not n or len(n)>100:return
  coords=[(v.lon,v.lat) for v in o.nodes if v.location.valid()]
  if len(coords)!=len(o.nodes) or len(coords)<2 or not any(bbox.covers(__import__('shapely').Point(x,y)) for x,y in coords):return
  g=LineString(coords)
  if g.is_empty or not g.is_valid:return
  for i in tree.query(g,predicate='intersects'):
   town=names[int(i)];clip=g.intersection(areas[int(i)])
   if clip.is_empty or clip.length<=1e-8:continue
   # Even non-drivable ways count as contradictory street-type evidence.
   identity=(town,n); inferred=typed[identity]
   street_type=ty or (next(iter(inferred)) if len(inferred)==1 else '')
   name_types[identity].add(street_type)
   if o.tags.get('highway') not in DRIVABLE or any(o.tags.get(k) in ('private','no') for k in ('access','vehicle','motor_vehicle','motorcar')):continue
   roads[(*identity,street_type)].append((int(o.id),clip))
Roads().apply_file(str(pbf),locations=True,idx='flex_mem')
def lines(g):
 if g.geom_type=='LineString': return [g] if g.length>1e-8 else []
 return [v for p in getattr(g,'geoms',[]) for v in lines(p)]
def sample(g):
 result=set()
 for line in lines(g):
  coords=list(line.coords)
  result.add(tuple(round(v,7) for v in coords[0]))
  for p,q in zip(coords,coords[1:]):
   steps=max(1,math.ceil(hav(p,q)/.100))
   for i in range(1,steps+1):
    result.add(tuple(round(p[j]+(q[j]-p[j])*i/steps,7) for j in [0,1]))
 return result
def connected(all_lines):
 # Distinct distant roads with the same name/type are ambiguous. Small gaps
 # (junction/cartography seams <= approximately 15m) are allowed only if
 # the *entire* geometry is one buffered component in the city projection.
 g=unary_union(all_lines).buffer(.00012)
 return g.geom_type=='Polygon'

candidates=[];reject=collections.Counter()
for (town,n,ty),segments in sorted(roads.items()):
 if not ty or len(name_types[town,n]|typed[town,n])!=1:
  reject['ambiguous_or_untyped']+=1;continue
 all_lines=[p for _,g in segments for p in lines(g)]
 if not all_lines or not connected(all_lines):
  reject['disconnected']+=1;continue
 pts=sorted({p for g in all_lines for p in sample(g)})
 if len(pts)<3 or len(pts)>3000:
  reject['sample_count']+=1;continue
 candidates.append((town,n,ty,sorted({id for id,_ in segments}),pts))
print('eligible groups',len(candidates),'sample points',sum(len(x[4]) for x in candidates),'preflight reject',dict(reject),flush=True)

proc=subprocess.Popen([str(P/'runtime/osrm/bin/osrm-routed'),'-a','MLD','-i','127.0.0.1','-p',str(a.port),'-t','2','-l','WARNING',str(P/'verified-graph/poltava.osrm')],cwd=P,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
def route(point):
 try:
  url=f'http://127.0.0.1:{a.port}/route/v1/driving/{ORIGIN[0]},{ORIGIN[1]};{point[0]},{point[1]}?overview=full&geometries=geojson&steps=false&generate_hints=false'
  # Disallow environment proxy routing (even for loopback).
  opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
  with opener.open(url,timeout=5) as response: r=json.load(response)
  if r.get('code')!='Ok':return None
  x=r['routes'][0];cs=x['geometry']['coordinates'];km=x['distance']/1000
  if not (len(cs)>=2 and all(len(c)>=2 and all(isinstance(v,(int,float)) and math.isfinite(v) for v in c[:2]) and abs(c[0])<=180 and abs(c[1])<=90 for c in cs)):return None
  if not (math.isfinite(km) and 0<km<=84 and hav(cs[0],ORIGIN)<=.05 and hav(cs[-1],point)<=.05 and km+.1>=hav(ORIGIN,point)):return None
  length=sum(hav(j,k) for j,k in zip(cs,cs[1:]))
  if length>km*1.05+.1 or km>length*1.05+.1:return None
  return round(km*1e6)
 except (OSError,ValueError,KeyError,IndexError,TypeError):return None
rows=[];evidence=[]
try:
 for i in range(100):
  if proc.poll() is not None:raise RuntimeError('native OSRM stopped')
  if route((34.55,49.58)) is not None:break
  time.sleep(.05)
 else:raise RuntimeError('native OSRM unavailable')
 with ThreadPoolExecutor(max_workers=4) as pool:
  for i,(town,n,ty,ids,points) in enumerate(candidates):
   values=list(pool.map(route,points))
   if any(x is None for x in values):
    reject['route_sample_failed']+=1;continue
   lo,hi=min(values),max(values)
   # Group can cross 15 km: still display its street-distance range only;
   # never present a bounded tariff for the uncovered portion.
   rows.append([town,n,ty,lo,hi,len(values),len(ids)])
   # Hash deterministic ordered point-route evidence, not house points.
   evidence.append([town,n,ty,sha(json.dumps([ids,points,values],separators=(',',':')).encode())])
   if i%100==0:print(i,'/',len(candidates),'accepted',len(rows),flush=True)
finally:
 with suppress(ProcessLookupError):proc.terminate()
 try:proc.wait(timeout=5)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
manifest={'schema':1,'attribution':'© OpenStreetMap contributors','license':'https://opendatacommons.org/licenses/odbl/1-0/','source':exact['source'],'snapshot':exact['snapshot'],'pbfSha256':exact['pbfSha256'],'graphSha256':exact['graphSha256'],'profileSha256':exact['profileSha256'],'engineSha256':exact['engineSha256'],'originSha256':exact['originSha256'],'validFrom':exact['generatedAt'],'expiresAt':exact['expiresAt'],'generatorSha256':sha(Path(__file__).read_bytes()),'ruleVersion':'street-road-sample-100m-all-verified-v1','rowCount':len(rows),'sampleCount':sum(r[-2] for r in rows),'evidenceSha256':sha(json.dumps(evidence,ensure_ascii=False,separators=(',',':')).encode()),'rowColumns':['settlementKey','streetKey','type','sampleMinMm','sampleMaxMm','samples','ways']}
out={'manifest':manifest,'rows':rows};a.output.parent.mkdir(parents=True,exist_ok=True)
a.output.write_text(json.dumps(out,ensure_ascii=False,separators=(',',':')),encoding='utf-8')
print('RESULT',len(rows),'rows',sum(r[-2] for r in rows),'verified routes',dict(reject),'sha',sha(a.output.read_bytes()),'towns',dict(collections.Counter(r[0] for r in rows)),flush=True)
