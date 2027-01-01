import fs from 'node:fs';import crypto from 'node:crypto';import assert from 'node:assert/strict';import {performance} from 'node:perf_hooks';
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
const read=n=>fs.readFileSync(new URL(n,import.meta.url));
const indexBytes=read('osm-address-index.json');
// Independent review pin, not read from the certificate or generator output.
const PINNED_INDEX_SHA256='99711aa821b1903e5a3e7a719ee75b3a1f09e1389c635f0505fbe99304f0d49e';
function verifyIndex(bytes,expectedSha){if(!/^[a-f0-9]{64}$/.test(expectedSha)||sha(bytes)!==expectedSha)throw Error('index digest');return JSON.parse(bytes)}
const index=verifyIndex(indexBytes,PINNED_INDEX_SHA256);const group=JSON.parse(read('group-status.json'));
const conflicts=new Set(group.ambiguous),shared=new Set(group.sharedCoordinates);
const origin=[34.5220309,49.5590151];
const direct=(lat,lon)=>{const [x,y,u,v]=[...origin,lon,lat].map(a=>a*Math.PI/180);return 6371000000*2*Math.asin(Math.min(1,Math.sqrt(Math.sin((v-y)/2)**2+Math.cos(y)*Math.cos(v)*Math.sin((u-x)/2)**2)))};
const expected={schema:1,addressIndexSha256:sha(indexBytes),addressResolverSha256:sha(read('../../../va4439-astra-final/supabase/functions/vacleaner-address-v1/index.ts')),originSha256:sha(JSON.stringify(origin)),graphSha256:'ab69ef8f53483588c1a12e8a4e4630378d2b0bd8ab7831eb955379db9bae7b0a',profileSha256:'bf10327d79739e9ff0c2131639455032b44287afb5226f0d0d590f5f9d533230',pbfSha256:index.pbfSha256,ruleVersion:'astra-50m-geometry-v1',validationCodeSha256:sha(read('build-cache.py')),identityCodeSha256:sha(read('group-index.mjs')),engineSha256:sha(read('../../runtime/osrm/bin/osrm-routed')),rowCount:index.rows.length};
// The explicit reviewer supplied pin is mandatory; never derive it from results.json,
 // cache bytes or any other generator-controlled output in the production path.
const args=process.argv.slice(2);
if(args.length!==2||args[0]!=='--expected-sha256'||!/^[a-f0-9]{64}$/.test(args[1]))throw Error('usage: node validate-cache.mjs --expected-sha256 <independently accepted cache digest>');
const hash=args[1];
const input=read('osm-route-certificates.json');
const objectMap=new Map(index.rows.map(r=>[r[5],[Math.round(r[3]*1e7),Math.round(r[4]*1e7)]]));
function hydrate(bytes,pinnedDigest,pinnedMetadata,{clock=Date.now,currentTrust}={}){
  if(typeof currentTrust!=='function')throw Error('active trust required');
  if(!/^[a-f0-9]{64}$/.test(pinnedDigest)||sha(bytes)!==pinnedDigest)throw Error('digest');
  const doc=JSON.parse(bytes),m=doc.manifest;
  if(!Object.keys(pinnedMetadata).every(k=>m[k]===pinnedMetadata[k]))throw Error('provenance');
  const now=clock();
  // Capture the accepted generation, not a mutable caller object.
  const trustPin=Object.freeze({cacheSha256:pinnedDigest,graphSha256:m.graphSha256,addressIndexSha256:m.addressIndexSha256,pbfSha256:m.pbfSha256,profileSha256:m.profileSha256,originSha256:m.originSha256,ruleVersion:m.ruleVersion});
  const trusted=()=>{try{const active=currentTrust();return Boolean(active&&Object.keys(trustPin).every(k=>active[k]===trustPin[k]));}catch{return false}};
  if(!trusted())throw Error('active trust');
  const generated=Date.parse(m.generatedAt),expires=Date.parse(m.expiresAt),snapshot=Date.parse(m.snapshot+'T00:00:00Z');
  if(!Number.isFinite(now)||!Number.isFinite(generated)||!Number.isFinite(expires)||m.snapshot!==index.snapshot||generated>now||expires<=now||expires<=generated||expires>snapshot+30*86400e3)throw Error('freshness');
  if(!Array.isArray(doc.rows)||doc.rows.length!==objectMap.size)throw Error('count');
  const found=new Map();
  for(const r of doc.rows){
    if(!Array.isArray(r)||!/^([nwr])[1-9]\d*$/.test(r[0])||r.slice(1).some(x=>!Number.isSafeInteger(x))||found.has(r[0]))throw Error('row');
    const [id,lat,lon,status,flags,road,outside,startSnap,endSnap,geom]=r;
    const expectedCoords=objectMap.get(id);
    if(!expectedCoords||expectedCoords[0]!==lat||expectedCoords[1]!==lon||status<0||status>6||flags!==(shared.has(id)?1:0)||conflicts.has(id)!==(status===6))throw Error('identity');
    if(status===0){
      if(r.length!==10||road<=0||road>84e6||outside<0||outside>road||startSnap<0||startSnap>50000||endSnap<0||endSnap>50000||geom<0||geom>road*1.05+100001||road>geom*1.05+100001||road+100001<direct(lat/1e7,lon/1e7))throw Error('geometry');
    }else if(r.length!==5)throw Error('reject row contains distance');
    found.set(id,r);
  }
  // Identity token is ONLY a server-side result of unique canonical resolution;
  // the client never supplies this object, ID, coordinates or proof.
  // Fail closed on every use in a long-lived Edge worker, even after a valid
  // startup. A retired generation must be freshly hydrated, not resurrected.
  let retired=false;
  return ({id,lat,lon,identityStatus})=>{
    if(retired)return null;
    let at;try{at=clock()}catch{retired=true;return null}
    if(!Number.isFinite(at)||at<generated||at>=expires||!trusted()){retired=true;return null;}
    if(identityStatus!=='exact')return null;
    const r=found.get(id);if(!r||r[1]!==Math.round(lat*1e7)||r[2]!==Math.round(lon*1e7)||r[3]!==0||r[4]!==0)return null;
    return {routeKm:Math.round(r[5]/1e5)/10,outsideKm:Math.round(r[6]/1e5)/10};
  };
}
const doc=JSON.parse(input);const now=Date.parse(doc.manifest.generatedAt)+1000;
const activeFor=(digest,metadata=expected)=>({cacheSha256:digest,graphSha256:metadata.graphSha256,addressIndexSha256:metadata.addressIndexSha256,pbfSha256:metadata.pbfSha256,profileSha256:metadata.profileSha256,originSha256:metadata.originSha256,ruleVersion:metadata.ruleVersion});
const fixtureOptions=(digest=hash,metadata=expected,at=now)=>({clock:()=>at,currentTrust:()=>activeFor(digest,metadata)});
let started=performance.now();const lookup=hydrate(input,hash,expected,fixtureOptions());const loadMs=performance.now()-started;
const key=r=>({id:r[0],lat:r[1]/1e7,lon:r[2]/1e7,identityStatus:'exact'});
for(const r of doc.rows)assert.equal(Boolean(lookup(key(r))),r[3]===0&&r[4]===0);
const good=doc.rows.find(r=>r[3]===0);const reject=doc.rows.find(r=>r[3]!==0);
assert(lookup(key(good)));assert.equal(lookup(key(reject)),null);assert.equal(lookup({...key(good),id:'w999999999999'}),null);assert.equal(lookup({...key(good),lat:(good[1]+1)/1e7}),null);assert.equal(lookup({...key(good),identityStatus:'ambiguous'}),null);
assert.throws(()=>hydrate(input,'wrong',expected,fixtureOptions()),/digest/);
assert.throws(()=>hydrate(input,hash,{...expected,graphSha256:'stale'},fixtureOptions()),/provenance/);
assert.throws(()=>hydrate(input,hash,expected,fixtureOptions(hash,expected,Date.parse(doc.manifest.expiresAt))),/freshness/);
assert.throws(()=>hydrate(input,hash,expected,{}),/active trust required/);
assert.throws(()=>verifyIndex(Buffer.concat([indexBytes,Buffer.from(' ')]),PINNED_INDEX_SHA256),/index digest/);
assert.throws(()=>hydrate(Buffer.concat([input,Buffer.from(' ')]),hash,expected,fixtureOptions()),/digest/);
const expiresAt=Date.parse(doc.manifest.expiresAt);
let at=expiresAt-1;const expiring=hydrate(input,hash,expected,{clock:()=>at,currentTrust:()=>activeFor(hash)});
assert(expiring(key(good)));at=expiresAt;assert.equal(expiring(key(good)),null);
at=expiresAt+1;assert.equal(expiring(key(good)),null);
at=now;assert.equal(expiring(key(good)),null); // expiry cannot be undone by clock rollback
for(const field of ['cacheSha256','graphSha256','addressIndexSha256','pbfSha256','profileSha256','originSha256','ruleVersion']){
  let active=activeFor(hash);const generation=hydrate(input,hash,expected,{clock:()=>now,currentTrust:()=>active});
  assert(generation(key(good)));active={...active,[field]:'changed'};assert.equal(generation(key(good)),null);
  active=activeFor(hash);assert.equal(generation(key(good)),null);
}
let activeState=activeFor(hash);const unavailable=hydrate(input,hash,expected,{clock:()=>now,currentTrust:()=>activeState});
activeState=null;assert.equal(unavailable(key(good)),null);
let invalidClockAt=now;const invalidClock=hydrate(input,hash,expected,{clock:()=>invalidClockAt,currentTrust:()=>activeFor(hash)});
invalidClockAt=NaN;assert.equal(invalidClock(key(good)),null);
assert.throws(()=>hydrate(input,hash,expected,{clock:()=>NaN,currentTrust:()=>activeFor(hash)}),/freshness/);
// Isolated adversarial structural tests intentionally pin synthetic mutated
// bytes to reach validation below the digest gate; not runtime trust.
function mutation(change,msg){const copy=structuredClone(doc);change(copy);const b=Buffer.from(JSON.stringify(copy)),digest=sha(b);assert.throws(()=>hydrate(b,digest,expected,fixtureOptions(digest)),msg)}
const goodIndex=doc.rows.indexOf(good),rejectIndex=doc.rows.indexOf(reject),ambiguousIndex=doc.rows.findIndex(r=>r[3]===6);
mutation(c=>c.rows[goodIndex][8]=50001,/geometry/);
mutation(c=>c.rows[goodIndex][5]=1,/geometry/);
mutation(c=>c.rows[rejectIndex].push(12000),/reject row/);
mutation(c=>c.rows[ambiguousIndex][3]=0,/identity/);
mutation(c=>c.rows[goodIndex][1]++,/identity/);
mutation(c=>c.rows[0]=c.rows[1],/row/);
mutation(c=>c.rows.pop(),/count/);
mutation(c=>c.manifest.profileSha256='wrong',/provenance/);
mutation(c=>c.manifest.expiresAt='2027-12-31T00:00:00Z',/freshness/);
const n=500000;started=performance.now();let hits=0;for(let i=0;i<n;i++)if(lookup(key(doc.rows[i%doc.rows.length])))hits++;
console.log(JSON.stringify({verifiedRows:doc.rows.length,negativeTests:39,loadMs:+loadMs.toFixed(3),iterations:n,lookupMs:+(performance.now()-started).toFixed(3),hits},null,2));
