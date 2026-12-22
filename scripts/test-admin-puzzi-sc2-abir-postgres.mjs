import fs from 'node:fs';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const pkg=process.env.VA_PGLITE_MODULE;
if(!pkg) throw Error('Provide pinned local PGlite 0.6.4 module path via VA_PGLITE_MODULE');
const {PGlite}=await import(pathToFileURL(pkg).href);
const path=process.argv[2]||'supabase/migrations/20261222101550_vacleaner_admin_puzzi_sc2_abir_bundle.sql';
const migration=fs.readFileSync(path,'utf8');
const initial=JSON.parse(fs.readFileSync('config/vacleaner.json','utf8')).catalog;
// Reconstruct pre-4418 canonical input; current shared config includes the public SKU.
delete initial.products.puzzi_sc2_abir;
initial.extras.premium_nozzles.requires=initial.extras.premium_nozzles.requires.filter(code=>code!=='puzzi_sc2_abir');
const oldMigration=fs.readFileSync('supabase/migrations/20260909113000_vacleaner_admin_puzzi_jimmy_abir_bundle.sql','utf8');
const oldGuard=fs.readFileSync('supabase/migrations/20260909114000_vacleaner_admin_bundle_guards.sql','utf8');
const three='puzzi_sc2_abir';
const old='puzzi_jimmy_abir';
let passed=0;
const ok=(text)=>{console.log('PASS '+text);passed++};
async function make(rawNozzles=true){
  const db=new PGlite();
  await db.exec(`create role anon;create role authenticated;create role service_role;
  create table public.vacleaner_settings(key text primary key,value jsonb not null,updated_at timestamptz default now());
  create table public.vacleaner_bookings(id bigint generated always as identity primary key, source text not null, product_code text not null);`);
  const cat=structuredClone(initial);
  // Live raw row uses condensed nozzles {label,price}; defaults fill compatibility in Edge.
  if(rawNozzles)delete cat.extras.premium_nozzles.requires;
  await db.query('insert into public.vacleaner_settings(key,value) values($1,$2)', ['catalog',cat]);
  await db.query('insert into public.vacleaner_settings(key,value) values($1,$2)', ['deposit_rules',{general:{day:2000,weekend:3000}}]);
  await db.exec(oldMigration); await db.exec(oldGuard);
  return db;
}
const read=async db=>(await db.query("select value from public.vacleaner_settings where key='catalog'")).rows[0].value;
let printedVersion=false;
for(const rawNozzles of [true,false]){
  const db=await make(rawNozzles);
  if(!printedVersion){console.log((await db.query('select version()')).rows[0].version);printedVersion=true}
  const before=await read(db);
  await db.exec(migration);
  const after=await read(db);
  const expected=structuredClone(before);
  expected.products[three]={
    label:'Premium Clean',shortLabel:'Premium Clean',category:'Комплект',description:'Миючий Puzzi + пароочисник SC 2 + робот для вікон.',weekday:1700,weekend:1800,saturdaySunday:2900,
    resources:{puzzi:1,sc2:1,abir:1},depositGroup:'general',imageKeys:['puzzi','sc2','abir'],adminOnly:true,aliases:['Premium Clean','Puzzi + SC 2 + робот','Puzzi + SC 2 + ABIR']
  };
  expected.extras.premium_nozzles.requires=[...(expected.extras.premium_nozzles.requires||initial.extras.premium_nozzles.requires),three];
  assert.deepEqual(after,expected);
  assert.deepEqual(after.products[old],before.products[old]);
  ok('atomic seed preserves every existing field; raw nozzles missing='+rawNozzles);
  const deposit=(await db.query("select value from public.vacleaner_settings where key='deposit_rules'")).rows[0].value;
  assert.deepEqual(deposit,{general:{day:2000,weekend:3000}});ok('deposit rules unchanged');
  // Generated settings payload from an older frontend has no new product and can omit nozzle compatibility.
  const oldPayload=structuredClone(initial);
  oldPayload.products.puzzi.weekday=750; oldPayload.extras.premium_nozzles.price=250; delete oldPayload.extras.premium_nozzles.requires;
  await db.query("update public.vacleaner_settings set value=$1 where key='catalog'",[oldPayload]);
  const normalized=await read(db);
  assert.deepEqual(normalized.products[three],after.products[three]);
  assert.deepEqual(normalized.extras.premium_nozzles.requires,after.extras.premium_nozzles.requires);
  assert.equal(normalized.products.puzzi.weekday,750); assert.equal(normalized.extras.premium_nozzles.price,250);
  assert.deepEqual(normalized.products[old],after.products[old]);ok('existing settings save retains both admin-only bundles and requested ordinary changes');
  // Attempted manual override of fixed tariff / resources / visibility is rejected by canonicalization.
  const tampered=structuredClone(normalized);
  Object.assign(tampered.products[three],{weekday:1750,weekend:1850,resources:{jimmy:1},adminOnly:false,saturdaySunday:2950});
  await db.query("update public.vacleaner_settings set value=$1 where key='catalog'",[tampered]);
  const final=await read(db);
  const edited=structuredClone(normalized);Object.assign(edited.products[three],{weekday:1750,weekend:1850,saturdaySunday:2950});
  assert.deepEqual(final,edited);ok('editable prices retained; tampered SKU cannot alter inventory or public exposure');
  // Edge .upsert emits INSERT ... ON CONFLICT, not ordinary UPDATE.
  for (const weekday of [760,770]) {
    const omission=structuredClone(oldPayload);omission.products.puzzi.weekday=weekday;
    await db.query("insert into public.vacleaner_settings (key,value) values ('catalog',$1) on conflict(key) do update set value=excluded.value",[omission]);
    const current=await read(db);
    assert.deepEqual(current.products[three],final.products[three]);
    assert.equal(current.products.puzzi.weekday,weekday);
  }
  ok('repeated legacy upserts preserve edited weekday, weekend and full-weekend prices');
  const afterLegacy=await read(db);
  const invalid=structuredClone(afterLegacy);invalid.products[three].weekday=-1;
  await assert.rejects(db.query("update public.vacleaner_settings set value=$1 where key='catalog'",[invalid]),/invalid_admin_bundle_price/);
  assert.deepEqual(await read(db),afterLegacy);ok('invalid price rejected without changes');
  await db.query('insert into public.vacleaner_bookings(source,product_code) values($1,$2)',['instagram',three]);
  await db.query('insert into public.vacleaner_bookings(source,product_code) values($1,$2)',['website',three]); // admin/manual website source
  await db.query('insert into public.vacleaner_bookings(source,product_code) values($1,$2)',['vacleaner_website','combo']);
  await assert.rejects(db.query('insert into public.vacleaner_bookings(source,product_code) values($1,$2)',['vacleaner_website',three]),/admin_only_product/);
  await assert.rejects(db.query("update public.vacleaner_bookings set source='vacleaner_website' where product_code=$1",[three]),/admin_only_product/);
  await assert.rejects(db.query("update public.vacleaner_bookings set product_code=$1 where source='vacleaner_website'",[three]),/admin_only_product/);
  await assert.rejects(db.query('insert into public.vacleaner_bookings(source,product_code) values($1,$2)',['vacleaner_website',old]),/admin_only_product/);
  assert.equal((await db.query('select count(*)::int n from public.vacleaner_bookings')).rows[0].n,3);
  ok('real triggers allow manual admin source, deny public insert and updates, preserve older public package');
  // Anonymous and authenticated roles cannot invoke the trigger functions directly.
  for(const role of ['anon','authenticated'])for(const fn of ['vacleaner_keep_puzzi_sc2_abir_v1','vacleaner_block_public_puzzi_sc2_abir_v1']){
    assert.equal((await db.query('select has_function_privilege($1,$2,\'execute\') yes',[role,'public.'+fn+'()'])).rows[0].yes,false);
  }
  ok('new trigger function direct EXECUTE denied to untrusted roles');
  await db.query("delete from public.vacleaner_settings where key='catalog'");
  await db.query("insert into public.vacleaner_settings(key,value) values ('catalog',$1)",[oldPayload]);
  assert.deepEqual((await read(db)).products[three],after.products[three]);
  ok('genuine new catalog insert on omission seeds the canonical defaults');
  await db.close();
}
// A collision must roll back ALL DDL and changes.
{
  const db=await make();
  const cat=await read(db);cat.products[three]={arbitrary:true};
  await db.query("update public.vacleaner_settings set value=$1 where key='catalog'",[cat]);
  const before=await read(db);
  await assert.rejects(db.exec(migration),/admin_bundle_already_exists/);
  await db.exec('rollback');
  assert.deepEqual(await read(db),before);
  assert.equal((await db.query("select to_regprocedure('public.vacleaner_keep_puzzi_sc2_abir_v1()') as fn")).rows[0].fn,null);
  ok('collision fails atomically including function/trigger creation');
  await db.close();
}
console.log('PASS '+passed+' PostgreSQL WASM integration scenarios');
