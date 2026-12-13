import test from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import {EventEmitter} from 'node:events';
import {createDrawFetcher,dnsAddresses,requestResolved} from '../electron/draw-network.cjs';
import {fetchJson} from '../electron/settlement-service.cjs';
import {decodeDraws,drawSource} from '../src/core/draws.js';
const url='https://www.lamlhc.com/result',host='www.lamlhc.com',ip='34.92.185.39';
const failure=()=>Object.assign(new Error('net::ERR_CERT_AUTHORITY_INVALID'),{code:'ERR_CERT_AUTHORITY_INVALID'});
const dns=(extra={})=>({Status:0,Question:[{name:host,type:1}],Answer:[{name:host,type:1,data:ip}],...extra});
const response=payload=>new Response(JSON.stringify(payload));

test('正常获取不调用解析重试，返回原响应',async()=>{
 const expected=new Response('ok');let requests=0;
 const fetch=createDrawFetcher(async target=>{assert.equal(target,url);return expected;},{request:async()=>{requests++;}});
 assert.equal(await fetch(url),expected);assert.equal(requests,0);
});

test('证书异常后经HTTPS DNS读取同一原站，本期号码与用户手工记录相符',async()=>{
 const calls=[],signal=AbortSignal.timeout(5000),options={method:'GET',redirect:'error',signal,headers:{Accept:'text/html'}};
 const fetch=createDrawFetcher(async(target,settings)=>{
  calls.push(target);if(target===url)throw failure();
  assert(target.startsWith('https://dns.alidns.com/resolve?'));assert.equal(settings.redirect,'error');
  return response(dns());
 },{request:async(target,settings,addresses)=>{
  assert.equal(target,url);assert.equal(settings,options);assert.deepEqual(addresses,[ip]);
  return new Response('<script>window.__NUXT__={mchkl:{results:[{openCode:"29,16,03,32,11,20,15",issue:"2026331",openTime:"2026-11-27 21:35:25"}]}};</script>');
 }});
 const html=await (await fetch(url,options)).text();
 const records=decodeDraws(html,drawSource('lamlhc-old','旧'),'旧',2026).records;
 assert.deepEqual(records[0].numbers,[29,16,3,32,11,20,15]);assert.equal(records[0].issue,'2026331');assert.equal(records[0].date,'2026-11-27');
 assert.equal(calls.length,2);
});

test('DNS记录校验匹配域名、别名链及公网地址',()=>{
 assert.deepEqual(dnsAddresses(dns({Question:{name:host+'.',type:1}}),host),[ip]);
 assert.deepEqual(dnsAddresses(dns({Answer:[{name:host,type:5,data:'origin.example.'},{name:'origin.example',type:1,data:ip}]}),host),[ip]);
 for(const payload of [dns({Status:2}),dns({Question:[{name:'other.test',type:1}]}),dns({Answer:[{name:'other.test',type:1,data:ip}]}),...['127.0.0.1','10.0.0.1','192.168.1.1','169.254.1.1','100.64.1.1','203.0.113.1','198.51.100.1','224.0.0.1','::1'].map(data=>dns({Answer:[{name:host,type:1,data}]}))])assert.throws(()=>dnsAddresses(payload,host));
});

test('地址无效时跳过返回 0.0.0.0 的解析站，用下一站的公网记录连接原站',async()=>{
 for(const error of [new Error('net::ERR_ADDRESS_INVALID'),new TypeError('fetch failed',{cause:{code:'ENOENT',syscall:'getaddrinfo'}})]){
  const calls=[];
  const fetch=createDrawFetcher(async target=>{
   calls.push(target);
   if(target===url)throw error;
   return response(dns({Answer:[{name:host,type:1,data:target.includes('alidns')?'0.0.0.0':ip}]}));
  },{request:async(target,settings,addresses)=>{
   assert.equal(target,url);assert.deepEqual(addresses,[ip]);return new Response('ok');
  }});
  assert.equal(await (await fetch(url)).text(),'ok');
  assert.deepEqual(calls,[url,'https://dns.alidns.com/resolve?name='+host+'&type=A','https://doh.pub/dns-query?name='+host+'&type=A']);
 }
});

test('解析服务失败或返回内网地址时换另一HTTPS解析服务，缓存过期后重查',async()=>{
 let clock=0,queries=0,origins=0;
 const fetch=createDrawFetcher(async target=>{
  if(target===url)throw failure();queries++;
  return target.includes('alidns')?response(dns({Answer:[{name:host,type:1,data:'127.0.0.1'}]})):response(dns());
 },{now:()=>clock,request:async()=>{origins++;return new Response('ok');}});
 await fetch(url);await fetch(url);assert.equal(queries,2);assert.equal(origins,2);
 clock=60001;await fetch(url);assert.equal(queries,4);
});

test('两个解析站都失败时明确报错，不发起原站连接；拒绝过大DNS响应',async()=>{
 let origins=0;
 const fetch=createDrawFetcher(async target=>{if(target===url)throw failure();return new Response('x'.repeat(65537));},{request:async()=>{origins++;}});
 await assert.rejects(fetch(url),/安全解析重试失败.*响应过大/);assert.equal(origins,0);
});

test('重试限定旧澳原站GET；其他来源、路径、方法、普通错误和已取消请求原样失败',async()=>{
 for(const [target,options,error] of [
  ['https://api.pengsai.pro/fetch_lottery.php',{},failure()],['http://www.lamlhc.com/result',{},failure()],
  [url+'?next=1',{},failure()],[url+'/other',{},failure()],['https://user@www.lamlhc.com/result',{},failure()],
  [url,{method:'POST'},failure()],[url,{},new Error('ordinary failure')],[url,{},Object.assign(new Error('missing file'),{code:'ENOENT',syscall:'open'})],[url,{signal:AbortSignal.abort()},failure()]
 ]){
  let calls=0;const fetch=createDrawFetcher(async()=>{calls++;throw error;},{request:()=>assert.fail('unexpected origin retry')});
  await assert.rejects(fetch(target,options),e=>e===error);assert.equal(calls,1);
 }
});

test('重试的HTTP重定向及失败仍被现有来源校验拒绝',async()=>{
 for(const status of [301,404,500]){
  const fetch=createDrawFetcher(async target=>{if(target===url)throw failure();return response(dns());},{request:async()=>new Response('error',{status,headers:{location:'http://other.test'}})});
  await assert.rejects(fetchJson({url,responseType:'text'},fetch),new RegExp('HTTP '+status));
 }
});

test('原站连接保留HTTPS原域名、SNI及严格证书验证，传递取消信号',async t=>{
 const error=new Error('intentional test stop'),signal=AbortSignal.timeout(1000);
 t.mock.method(https,'request',(target,options)=>{
  assert.equal(target,url);assert.equal(options.servername,host);assert.equal(options.rejectUnauthorized,true);assert.equal(options.signal,signal);assert.equal(options.agent,false);
  options.lookup(host,{all:true},(err,records)=>{assert.equal(err,null);assert.deepEqual(records,[{address:ip,family:4}]);});
  const req=new EventEmitter();req.setTimeout=()=>{};req.end=()=>queueMicrotask(()=>req.emit('error',error));return req;
 });
 await assert.rejects(requestResolved(url,{signal},[ip]),e=>e===error);
});
