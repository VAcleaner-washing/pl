import sys,subprocess,time,urllib.request,json,os,statistics,math,pathlib,resource,hashlib,gzip,collections
from datetime import datetime, timedelta,timezone
ROOT=pathlib.Path(__file__).resolve().parent
P=ROOT.parent.parent
INDEX=pathlib.Path(sys.argv[1]).resolve()
EXPECTED=sys.argv[2]
RESOLVER=P.parent/'va4439-astra-final/supabase/functions/vacleaner-address-v1/index.ts'
origin=(34.5220309,49.5590151)
center=(34.5514,49.5883)
sha=lambda b:hashlib.sha256(b).hexdigest()
def manifest_hash(files,base):
 h=hashlib.sha256()
 for f in sorted(files,key=lambda f:str(f.relative_to(base))):
  h.update(str(f.relative_to(base)).encode()+b'\0'+hashlib.sha256(f.read_bytes()).digest())
 return h.hexdigest()
def hav(a,b):
 x,y=map(math.radians,a);u,v=map(math.radians,b)
 q=math.sin((v-y)/2)**2+math.cos(y)*math.cos(v)*math.sin((u-x)/2)**2
 return 6371*2*math.asin(min(1,math.sqrt(q)))
def geomkm(coords,start=0):return sum(hav(a,b) for a,b in zip(coords[start:],coords[start+1:]))
def validate(result,p):
 try:
  if result['code']!='Ok':return 1,None
  route=result['routes'][0];coords=route['geometry']['coordinates'];km=route['distance']/1000
  if not (len(coords)>=2 and all(len(c)>=2 and all(isinstance(x,(int,float)) and math.isfinite(x) for x in c[:2]) and abs(c[0])<=180 and abs(c[1])<=90 for c in coords) and math.isfinite(km) and 0<km<=84):return 2,None
  a=hav(coords[0],origin);b=hav(coords[-1],p);length=geomkm(coords);direct=hav(origin,p)
  if a>.05 or b>.05:return 3,None
  if km+.1<direct or length>km*1.05+.1 or km>length*1.05+.1:return 4,None
  outside=0
  if hav(center,p)>7:
   idx=next((max(i-1,0) for i,c in enumerate(coords) if hav(center,c)>7),0)
   outside=min(km,geomkm(coords,idx))
  return 0,[round(x*1_000_000) for x in (km,outside,a,b,length)]
 except (KeyError,TypeError,IndexError,ValueError,ArithmeticError):return 2,None
data=json.loads(INDEX.read_bytes());groups=json.loads((ROOT/'group-status.json').read_text())
assert len(data['rows'])==len({r[5] for r in data['rows']}) and len(data['rows'])>=7794
assert sha(INDEX.read_bytes())==EXPECTED
assert sha((P/'verified-graph/poltava.osm.pbf').read_bytes())==data['pbfSha256']
graphhash=manifest_hash((P/'verified-graph').glob('*.osrm.*'),P/'verified-graph');assert graphhash=='ab69ef8f53483588c1a12e8a4e4630378d2b0bd8ab7831eb955379db9bae7b0a',graphhash
profilehash=manifest_hash([f for f in (P/'runtime/osrm/share/profiles').rglob('*') if f.is_file()],P/'runtime/osrm/share/profiles')
ambiguous=set(groups['ambiguous']);shared=set(groups['sharedCoordinates']);port=18583
proc=subprocess.Popen([str(P/'runtime/osrm/bin/osrm-routed'),'-a','MLD','-i','127.0.0.1','-p',str(port),'-t','2','-l','WARNING',str(P/'verified-graph/poltava.osrm')],cwd=P,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
opener=urllib.request.build_opener(urllib.request.ProxyHandler({}))
def request(point):
 p=point
 url=f'http://127.0.0.1:{port}/route/v1/driving/{origin[0]},{origin[1]};{p[0]},{p[1]}?overview=full&geometries=geojson&steps=false&generate_hints=false'
 stamp=time.perf_counter()
 with opener.open(url,timeout=3) as r: result=json.load(r)
 return validate(result,p),(time.perf_counter()-stamp)*1000
try:
 for _ in range(100):
  if proc.poll() is not None:raise RuntimeError(f'router exited {proc.returncode}')
  try: request((data['rows'][0][4],data['rows'][0][3]));break
  except OSError:time.sleep(.05)
 else:raise RuntimeError('router unavailable')
 start=time.perf_counter();rows=[];timings=[];status_counts=collections.Counter();zones=collections.Counter();road_status=collections.Counter();threshold_sensitivity=collections.Counter()
 for i,(town,street,house,lat,lon,id) in enumerate(data['rows']):
  assert math.isfinite(lat) and math.isfinite(lon) and abs(lat)<=90 and abs(lon)<=180
  try:(status,evidence),ms=request((lon,lat))
  except OSError:status,evidence,ms=5,None,3000
  timings.append(ms);road_status[status]+=1
  # Every object receives exactly one record. Ambiguous canonical groups have
  # no usable distances; shared points alone do not establish identity.
  flags=(1 if id in shared else 0)
  if id in ambiguous:status=6
  row=[id,round(lat*1e7),round(lon*1e7),status,flags]
  if status==0:
   row+=evidence
   km=evidence[0]/1e6;rounded=math.floor(km*10+.5)/10
   zone=next((str(n) for n in (4,6,8,10,15) if rounded<=n),'outside_15')
   zones[zone]+=1
   for edge in (4,6,8,10,15):
    if abs(km-(edge+.05))<=.1:threshold_sensitivity[str(edge)]+=1
  rows.append(row);status_counts[status]+=1
  if (i+1)%1000==0:print('processed',i+1, 'seconds',round(time.perf_counter()-start,2),flush=True)
 elapsed=time.perf_counter()-start;now=datetime.now(timezone.utc)
 r={'manifest':{'schema':1,'attribution':data['attribution'],'license':data['license'],'source':data['source'],'snapshot':data['snapshot'],'pbfSha256':data['pbfSha256'],'graphSha256':graphhash,'profileSha256':profilehash,'engine':'OSRM 26.10.0 MLD stock car.lua','engineSha256':sha((P/'runtime/osrm/bin/osrm-routed').read_bytes()),'profileHashMethod':'sorted profile-relative filename + NUL + binary SHA256 digest','addressResolverSha256':sha(RESOLVER.read_bytes()),'originSha256':sha(json.dumps(origin,separators=(',',':')).encode()),'addressIndexSha256':sha(INDEX.read_bytes()),'ruleVersion':'astra-50m-geometry-v1','validationCodeSha256':sha(pathlib.Path(__file__).read_bytes()),'identityCodeSha256':sha((ROOT/'group-index.mjs').read_bytes()),'generatedAt':now.isoformat(),'expiresAt':min(now+timedelta(days=30),datetime.fromisoformat(data['snapshot']).replace(tzinfo=timezone.utc)+timedelta(days=30)).isoformat(),'rowCount':len(rows),'units':'E7 coordinates / millimetres','rowColumns':['osm_id','latitudeE7','longitudeE7','status','flags','roadMm','outsideMm','originSnapMm','destinationSnapMm','geometryMm'],'statusLegend':{'0':'route verified; independent address identity still required','1':'no route','2':'invalid route','3':'endpoint snap >50m','4':'geometry/direct distance mismatch','5':'local request error','6':'ambiguous canonical address; no price'},'flagsLegend':{'1':'shared coordinate; not unique address proof'}},'rows':rows}
 payload=json.dumps(r,separators=(',',':'),ensure_ascii=False).encode();(ROOT/'osm-route-certificates.json').write_bytes(payload);(ROOT/'osm-route-certificates.json.gz').write_bytes(gzip.compress(payload,compresslevel=9,mtime=0))
 timings.sort();result={'scope':'Expanded general public OSM objects only; local offline OSRM; no historical customers','statusCounts':dict(status_counts),'rawRoutingStatusCounts':dict(road_status),'zoneUpperBoundCounts':dict(zones),'nearPricingBoundaryWithin100m':dict(threshold_sensitivity),'identityCounts':groups['counts'],'elapsedSeconds':round(elapsed,3),'routesPerSecond':round(len(rows)/elapsed,2),'p50LocalMs':round(statistics.median(timings),3),'p95LocalMs':round(timings[math.ceil(.95*len(timings))-1],3),'maxLocalMs':round(max(timings),3),'cacheBytes':len(payload),'gzipBytes':(ROOT/'osm-route-certificates.json.gz').stat().st_size,'cacheSha256':sha(payload)}
finally:
 proc.terminate()
 try:proc.wait(timeout=5)
 except subprocess.TimeoutExpired:proc.kill();proc.wait()
if 'result' in globals():
 result['nativePeakRSSMiB']=round(resource.getrusage(resource.RUSAGE_CHILDREN).ru_maxrss/1024,2)
 (ROOT/'results.json').write_text(json.dumps(result,ensure_ascii=False,indent=2));print(json.dumps(result,ensure_ascii=False,indent=2))
