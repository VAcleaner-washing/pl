import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {stripTypeScriptTypes} from 'node:module';

// Execute the actual four compiled parsers, not a parallel reimplementation.
// All strings are deliberately synthetic; no network or customer data.
const read=file=>fs.readFileSync(file,'utf8');
const strip=source=>stripTypeScriptTypes(source,{mode:'transform'});
const take=(source,start,end)=>{
 const a=source.indexOf(start), b=source.indexOf(end,a+start.length);
 assert(a>=0&&b>a,`${start} .. ${end}`);
 return source.slice(a,b);
};
const front=read('assets/address-autocomplete.js');
const edge=strip(read('supabase/functions/vacleaner-address-v1/index.ts'));
const bookingTs=strip(read('supabase/functions/vacleaner-booking-v5/index.ts'));
const bookingJs=read('supabase/functions/vacleaner-booking-v5/index.deploy.js');
const adminTs=strip(read('supabase/functions/vacleaner-admin-bookings-v4/index.ts'));
const adminJs=read('supabase/functions/vacleaner-admin-bookings-v4/index.deploy.js');
const parsers=[
 ['browser',take(front,'function parseDeliveryAddress(','window.__VAC_PARSE_DELIVERY_ADDRESS__=')+take(front,'function normalizeSettlement(','function localDeliverySettlement(')],
 ['address Edge TS',take(edge,'function parseDeliveryAddress(','const STREET_TYPE_AT_START')],
 ['booking Edge TS',take(bookingTs,'function normalizeSettlement(','async function authoritativeDistanceQuote(')],
 ['booking Edge deployment JS',take(bookingJs,'function normalizeSettlement(','async function authoritativeDistanceQuote(')],
 ['admin Edge TS',take(adminTs,'function parseDeliveryAddress(','function deliveryRouteSnapshot(')],
 ['admin Edge deployment JS',take(adminJs,'function parseDeliveryAddress(','function deliveryRouteSnapshot(')],
].map(([name,source])=>{const context=vm.createContext({});vm.runInContext(source,context);return [name,context]});
const fixtures=[
 ['Гожули Лавчанська 9123','Гожули','Лавчанська','9123',true],
 ['Мильці Центральна 9123-А','Мильці','Центральна','9123-А',true],
 ['Центральна 9123 Мильці','Мильці','Центральна','9123',true],
 ['с.Гожули вул. Тестова 9123','Гожули','вул. Тестова','9123',true],
 ['Старі Санжари Шкільна 9123/2','Старі Санжари','Шкільна','9123/2',true],
 ['Шкільна 9123/2 Старі Санжари','Старі Санжари','Шкільна','9123/2',true],
 ['вулиця Гожули 9123','','вулиця Гожули','9123',true],
 ['Мильцівська 9123','','Мильцівська','9123',true],
 ['м.Полтава вул. Тестова 9123','Полтава','вул. Тестова','9123',true],
 ['м.Полтава, вул. Тестова 9123','Полтава','вул. Тестова','9123',true],
 ['с.Розсошенці, вул. Тестова 9123','Розсошенці','вул. Тестова','9123',true],
 ['с.Розсошенці вул. Тестова 9123','Розсошенці','вул. Тестова','9123',true],
 ['смт.Тестове, пров. Вигаданий 9123-А','Тестове','пров. Вигаданий','9123-А',true],
 ['вул. Тестова 9123, м.Полтава','Полтава','вул. Тестова','9123',true],
 ['вул. Тестова 9123, с.Розсошенці','Розсошенці','вул. Тестова','9123',true],
 ['м. Poltava, пров. Вигаданий 9123','Полтава','пров. Вигаданий','9123',true],
 ['с.Rozsoshentsi, пров. Вигаданий 9123','Розсошенці','пров. Вигаданий','9123',true],
 ['село Тестове вул. Вигадана 9123/2','Тестове','вул. Вигадана','9123/2',true],
 ['вул. Тестова 9123','','вул. Тестова','9123',true],
 ['м.Полтава вул. Тестова 9123 · під’їзд 3','Полтава','вул. Тестова','9123',true],
 ['м.Полтава вул. Тестова 9123 під’їзд 3','','м.Полтава вул. Тестова 9123 під’їзд','3',false],
];
// Public street names must not be mistaken for contact instructions.
for(const [name,ctx] of parsers){
 for(const [query,settlement,street,house] of [
  ['Полтава, Телефонний провулок 1','Полтава','Телефонний провулок','1'],
  ['Полтава, провулок Телефонний 10-А','Полтава','провулок Телефонний','10-А'],
  ['Телефонний провулок 10-А','','Телефонний провулок','10-А'],
 ])assert.deepEqual(JSON.parse(JSON.stringify(ctx.parseDeliveryAddress(query))),{street,house,settlement,safe:true},name+': '+query);
 for(const fragment of ['телефон 123456789','телефон123 456 789','телефонний номер 123 456 789','телефоны 123 456 789','телефонный номер 123 456 789','номер квартиры 12','домофоны 12','Телефонний 123 456 789','Телефонний провулок 1 телефон 123 456 789','тел. 123 456','квартира 3','кв3','кв.3','під’їзд2','домофону 42','орієнтир дерево','поверх 2','+380','abc@xyz','1234567'])
  assert.equal(ctx.parseDeliveryAddress('Полтава, вул. Тестова 1 '+fragment).safe,false,name+': '+fragment);
}
const local=new Set(['Полтава','Розсошенці']);
const pricing={local:250,localSettlements:[...local],zones:[{amount:350,maxKm:15}],maxRouteKm:15};
for(const [query,settlement,street,house,safe] of fixtures){
 for(const [name,ctx] of parsers){
  const parsed=JSON.parse(JSON.stringify(ctx.parseDeliveryAddress(query)));
  assert.deepEqual(parsed,{street,house,settlement,safe},`${name}: ${query}`);
  if(ctx.deliveryQuote){
   const quote=ctx.deliveryQuote('delivery',query,false,null,pricing);
   assert.equal(quote.settlement,settlement,`${name}: snapshot ${query}`);
   assert.equal(quote.amount,local.has(settlement)?250:0,`${name}: legacy manual amount ${query}`);
   assert.equal(quote.quoteRequired,!local.has(settlement),`${name}: legacy agreement ${query}`);
  }
 }
}
for(const [name,ctx] of parsers.filter(([,ctx])=>ctx.normalizeSettlement)){
 for(const [raw,expected] of [['м.Полтава','полтава'],['с.Розсошенці','розсошенці'],['смт.Тестове','тестове'],['м.Poltava','полтава']])assert.equal(ctx.normalizeSettlement(raw),expected,`${name}: ${raw}`);
}
console.log(`PASS ${fixtures.length*parsers.length} actual parser cases + 138 contact-boundary controls and manual legacy amount/settlement parity (no network)`);
