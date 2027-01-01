import fs from 'node:fs';import vm from 'node:vm';import {stripTypeScriptTypes} from 'node:module';
const indexPath=process.argv[2];if(!indexPath)throw Error('exact public index path required');
const index=JSON.parse(fs.readFileSync(indexPath));
const source=stripTypeScriptTypes(fs.readFileSync(new URL('../../../va4439-astra-final/supabase/functions/vacleaner-address-v1/index.ts',import.meta.url),'utf8').replace(/^import[^\n]+\n/gm,''),{mode:'transform'});
const sandbox={localAddressIndex:index,Deno:{env:{get:()=> 'fixture'},serve:()=>{}},createClient:()=>null,Request,Response,URL,AbortController,setTimeout,clearTimeout,console,fetch:()=>{throw Error('no network')}};
vm.runInNewContext(source+'\n;globalThis.keys=localAddressIndex.rows.map(([town,street,house,lat,lon,id])=>{const s=routeStreet(street,town);return [id,routeSettlement(town),s.name,s.type,routeHouse(house),lat,lon]});',sandbox);
const groups=new Map();for(const row of sandbox.keys){const k=JSON.stringify([row[1],row[2],row[4]]); const group=groups.get(k)||[];group.push(row);groups.set(k,group)}
// Conservative: even sub-metre coordinate discrepancies require independent resolution.
const ambiguous=new Set();let duplicateAddressGroups=0, distinctCoordinateGroups=0, typeConflictGroups=0,sameCoordinateGroups=0;
for(const group of groups.values())if(group.length>1){duplicateAddressGroups++;const points=new Set(group.map(r=>JSON.stringify(r.slice(5))));const types=new Set(group.map(r=>r[3]).filter(Boolean));if(points.size>1)distinctCoordinateGroups++;else sameCoordinateGroups++;if(types.size>1)typeConflictGroups++;if(points.size>1||types.size>1)group.forEach(r=>ambiguous.add(r[0]));}
const coords=new Map();for(const row of sandbox.keys){const k=JSON.stringify(row.slice(5));const group=coords.get(k)||[];group.push(row);coords.set(k,group)}
const duplicateCoordinateGroups=[...coords.values()].filter(g=>g.length>1);
const crossAddressSameCoordinate=duplicateCoordinateGroups.filter(g=>new Set(g.map(r=>JSON.stringify([r[1],r[2],r[4]]))).size>1);
// Shared exact point is not proof of unique address. Cache separately by OSM ID
// and retain a flag; every use requires independent unique canonical resolution.
const sharedCoordinates=new Set(duplicateCoordinateGroups.flatMap(g=>g.map(r=>r[0])));
fs.writeFileSync(new URL('group-status.json',import.meta.url),JSON.stringify({ambiguous:[...ambiguous],sharedCoordinates:[...sharedCoordinates],counts:{objects:sandbox.keys.length,canonicalGroups:groups.size,duplicateAddressGroups,distinctCoordinateGroups,typeConflictGroups,sameCoordinateGroups,ambiguousObjects:ambiguous.size,duplicateCoordinateGroups:duplicateCoordinateGroups.length,crossAddressSameCoordinateGroups:crossAddressSameCoordinate.length,sharedCoordinateObjects:sharedCoordinates.size}}));
