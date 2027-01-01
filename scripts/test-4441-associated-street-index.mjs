import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';
const dir='supabase/functions/vacleaner-address-v1/';
const snapshot=JSON.parse(fs.readFileSync(dir+'osm-address-index.json','utf8'));
assert.equal(snapshot.license,'https://opendatacommons.org/licenses/odbl/1-0/');
assert.match(snapshot.pbfSha256,/^[a-f0-9]{64}$/);
const evidence=snapshot.associatedStreetEvidence;
assert(evidence&&Object.keys(evidence).length>0);
const rowsById=new Map(snapshot.rows.map(row=>[row[5],row]));
for(const [id,rid] of Object.entries(evidence)){
 assert.match(id,/^[wr][1-9]\d*$/);assert(Number.isSafeInteger(rid)&&rid>0);
 const row=rowsById.get(id);assert(row&&row[0]&&row[1]&&row[2]&&Number.isFinite(row[3])&&Number.isFinite(row[4]));
 assert(Math.hypot((row[4]-34.5514)*72.4,(row[3]-49.5883)*111.2)<=20.0001);
}
const source=stripTypeScriptTypes(fs.readFileSync(dir+'index.ts','utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
let handler,external=0;
vm.runInNewContext(source,{localAddressIndex:snapshot,Deno:{env:{get:()=>undefined},serve:fn=>handler=fn},createClient:()=>{throw Error('unexpected DB')},Request,Response,URL,AbortController,setTimeout,clearTimeout,console,fetch:async()=>{external++;throw Error('no network')}});
// Dynamically choose public source-wide examples, not any customer fixture.
const candidates=Object.keys(evidence).map(id=>rowsById.get(id)).filter(row=>row[0]==='Полтава'&&/^\d+$/.test(row[2]));
let verified=0;
for(const row of candidates.slice(0,30)){
 const request=new Request('https://fixture.invalid',{method:'POST',headers:{Origin:'https://vacleaner.pp.ua'},body:JSON.stringify({q:row.slice(0,3).join(', '),publicLookup:true})});
 const before=external;
 const result=await(await handler(request)).json();
 if(result.suggestions.length!==1||result.suggestions[0].manualAddress)continue;
 const s=result.suggestions[0];
 assert.equal(s.provider,'osm_local_index');assert.equal(s.lat,row[3]);assert.equal(s.lon,row[4]);assert.equal(s.houseNumber,row[2]);assert.equal(s.settlement,row[0]);assert.equal(external,before);
 assert(!('routeKm' in s)&&!('pricingDistanceKm' in s));
 verified++;
}
assert.equal(verified,30,'expected exact local controls, not provider fallback');assert.equal(external,0);
console.log('PASS source-wide relation evidence '+Object.keys(evidence).length+' rows; '+verified+'/30 exact local lookup controls (zero provider use for verified controls)');
