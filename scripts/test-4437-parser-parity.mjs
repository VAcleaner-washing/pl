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
const parsers=[
 ['browser',take(front,'function parseDeliveryAddress(','window.__VAC_PARSE_DELIVERY_ADDRESS__=')+take(front,'function normalizeSettlement(','function localDeliverySettlement(')],
 ['address Edge TS',take(edge,'function parseDeliveryAddress(','const STREET_TYPE_AT_START')],
 ['booking Edge TS',take(bookingTs,'function normalizeSettlement(','async function authoritativeDistanceQuote(')],
 ['booking Edge deployment JS',take(bookingJs,'function normalizeSettlement(','async function authoritativeDistanceQuote(')],
].map(([name,source])=>{const context=vm.createContext({});vm.runInContext(source,context);return [name,context]});
const fixtures=[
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
console.log(`PASS ${fixtures.length*parsers.length} actual parser cases and manual legacy amount/settlement parity (no network)`);
