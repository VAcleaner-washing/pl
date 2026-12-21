const {runInNewContext}=require('node:vm');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const {test}=require('node:test');
const code=fs.readFileSync(process.argv[2]||'admin/sw.js','utf8');
const build=code.match(/const CACHE='vacleaner-manager-(\d+)'/)?.[1];
assert.ok(build,'PWA build expected');
const css=(content='body{color:red}')=>new Response(content,{headers:{'Content-Type':'text/css; charset=utf-8'}});
const html=()=>new Response('<html>upstream</html>',{headers:{'Content-Type':'text/html'}});
const status=status=>new Response('server response',{status});
async function check(response, cached, path='/assets/admin-v250.css?v='+build){
 const handlers={};let writes=0;
 runInNewContext(code,{URL,Response,self:{addEventListener(k,v){handlers[k]=v},location:{origin:'https://vacleaner.pp.ua'}},
 caches:{async open(){return{async match(){return cached?.clone()},async put(){writes++}}}},
 fetch:async()=>{if(response instanceof Error)throw response;return response;}});
 let pending;const background=[];
 handlers.fetch({request:{method:'GET',url:'https://vacleaner.pp.ua'+path},respondWith(r){pending=r},waitUntil(p){background.push(p)}});
 const r=await pending;await Promise.all(background);return [r.status,await r.text(),writes];
}
test('HTTP 503 uses exact cached stylesheet',async()=>assert.deepEqual(await check(status(503),css()),[200,'body{color:red}',0]));
test('200 HTML does not overwrite valid cached stylesheet',async()=>assert.deepEqual(await check(html(),css()),[200,'body{color:red}',0]));
test('200 CSS is returned and stored',async()=>assert.deepEqual(await check(css('fresh'),css()),[200,'fresh',1]));
test('no cached CSS means honest 503 instead of HTML',async()=>assert.deepEqual(await check(html()),[503,'Стилі тимчасово недоступні',0]));
test('network rejection uses valid cached CSS',async()=>assert.deepEqual(await check(Error('network'),css()),[200,'body{color:red}',0]));
test('network rejection refuses polluted CSS cache',async()=>assert.deepEqual(await check(Error('network'),html()),[503,'Офлайн',0]));
test('403 is not replaced by cache',async()=>assert.deepEqual(await check(status(403),css()),[403,'server response',0]));
test('other build URLs retain existing behavior',async()=>assert.deepEqual(await check(status(503),css(),'/assets/admin-v250.css?v=0'),[503,'server response',0]));
