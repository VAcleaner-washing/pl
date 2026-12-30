// Isolated integration test of the exact SQL applied by the migration.
import assert from 'node:assert/strict';
import fs from 'node:fs';
const { PGlite } = await import(process.env.VACLEANER_PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create table public.vacleaner_settings (key text primary key,value jsonb,updated_at timestamptz not null);
    create table public.vacleaner_bookings (id text primary key,extras jsonb not null,fulfillment text not null,status text not null,
      prepayment_paid boolean not null default false,delivery_amount int default 0);
    insert into vacleaner_settings values ('delivery_fee', '{"deliveryZonesV2":{"policyVersion":2,"zones":[{"amount":250}]}}', '2026-12-30T00:00:00Z');
  `);
  await db.exec(fs.readFileSync('supabase/migrations/20261230150000_vacleaner_delivery_quote_write_guard.sql', 'utf8'));
  const oldPolicy={policyVersion:2,zones:[{amount:250}]};
  const nextPolicy={policyVersion:2,zones:[{amount:300}]};
  const initialRevision='2026-12-30T00:00:00Z';
  const quote=(quote_id,revision,policy,quote_required=false)=>({delivery:{
    tariff_version:2,quote_id,tariff_revision:revision,quote_policy:policy,quote_required,
  }});
  const insert=(id,extras,status='pending')=>db.query(
    'insert into vacleaner_bookings(id,extras,fulfillment,status) values($1,$2,$3,$4) returning extras',
    [id,extras,'delivery',status]);
  const created=await insert('agreed',quote('agreed',initialRevision,oldPolicy));
  assert(!Object.hasOwn(created.rows[0].extras.delivery,'quote_policy'),'private compare payload not persisted');
  const changed = await db.query('update vacleaner_settings set value=$1,updated_at=$2 where key=$3 returning updated_at::text as revision',
    [{deliveryZonesV2:nextPolicy},initialRevision,'delivery_fee']);
  const nextRevision=changed.rows[0].revision;
  assert(Date.parse(nextRevision)>=Date.parse(initialRevision));
  assert.notEqual(nextRevision.replace(' ','T').replace('+00','Z'),initialRevision,'same-tick update advances the revision');
  await assert.rejects(insert('stale',quote('stale',initialRevision,oldPolicy)),/delivery_quote_changed/);
  await assert.rejects(insert('same-revision-stale-policy',quote('policy',nextRevision,oldPolicy)),/delivery_quote_changed/);
  await assert.rejects(insert('missing', { delivery: {tariff_version:2} }),/delivery_quote_changed/);
  await assert.rejects(db.query('update vacleaner_bookings set extras=$1 where id=$2',[quote('reprice',initialRevision,oldPolicy),'agreed']),/delivery_quote_changed/);
  await db.exec("update vacleaner_bookings set delivery_amount=125, status='issued' where id='agreed'");
  assert.equal((await db.query("select status from vacleaner_bookings where id='agreed'")).rows[0].status,'issued');
  await assert.rejects(db.exec("update vacleaner_bookings set extras='{}' where id='agreed'"),/delivery_quote_refresh_required/);
  await insert('awaiting',quote('awaiting',nextRevision,nextPolicy,true));
  for(const status of ['waiting_payment','confirmed','issued','completed']){
    await assert.rejects(db.query('update vacleaner_bookings set status=$1 where id=$2',[status,'awaiting']),/delivery_quote_required/);
  }
  await assert.rejects(db.exec("update vacleaner_bookings set prepayment_paid=true where id='awaiting'"),/delivery_quote_required/);
  await assert.rejects(db.exec("update vacleaner_bookings set extras=extras || '{\"prepayment_waiver\":{\"active\":true}}' where id='awaiting'"),/delivery_quote_required/);
  await db.query('update vacleaner_bookings set extras=$1 where id=$2',[quote('settled',nextRevision,nextPolicy),'awaiting']);
  await db.exec("update vacleaner_bookings set prepayment_paid=true,status='confirmed' where id='awaiting'");
  await insert('legacy',{},'confirmed');
  console.log('PASS v2 SQL stale revision and policy, guarded payment paths, historic and legacy compatibility');
} finally {
  await db.close();
}
