const https=require('node:https');
const {Readable}=require('node:stream');
const {isIP}=require('node:net');
const HOST='www.lamlhc.com';
const RESOLVERS=['https://dns.alidns.com/resolve','https://doh.pub/dns-query'];
const cleanName=name=>String(name||'').toLowerCase().replace(/\.$/,'');
function publicIPv4(value){
  if(isIP(value)!==4)return false;
  const [a,b,c]=value.split('.').map(Number);
  return !(a===0||a===10||a===127||a>=224||a===169&&b===254||a===172&&b>=16&&b<=31||a===192&&(b===168||b===0||b===2)||a===100&&b>=64&&b<=127||a===198&&[18,19].includes(b)||a===198&&b===51&&c===100||a===203&&b===0&&c===113);
}
function dnsAddresses(payload,hostname){
  const questions=Array.isArray(payload?.Question)?payload.Question:[payload?.Question];
  if(payload?.Status!==0||!questions.some(q=>cleanName(q?.name)===hostname&&q.type===1)||!Array.isArray(payload.Answer))throw new Error('安全DNS未返回匹配的域名记录');
  const names=new Set([hostname]);
  for(let i=0;i<8;i++)for(const r of payload.Answer)if(r.type===5&&names.has(cleanName(r.name)))names.add(cleanName(r.data));
  const addresses=[...new Set(payload.Answer.filter(r=>r.type===1&&names.has(cleanName(r.name))&&publicIPv4(r.data)).map(r=>r.data))];
  if(!addresses.length)throw new Error('安全DNS没有返回有效公网地址');
  return addresses;
}
// Connect to the resolved address while retaining the original HTTPS hostname,
// SNI and certificate validation. Redirects remain visible to fetchJson.
function requestResolved(url,options,addresses){
  return new Promise((resolve,reject)=>{
    const req=https.request(url,{method:'GET',headers:options.headers,agent:false,servername:HOST,rejectUnauthorized:true,signal:options.signal,
      lookup:(_name,settings,callback)=>settings.all?callback(null,addresses.map(address=>({address,family:4}))):callback(null,addresses[0],4)},res=>{
      try{resolve(new Response(Readable.toWeb(res),{status:res.statusCode,statusText:res.statusMessage,headers:res.headers}));}
      catch(error){res.destroy();reject(error);}
    });
    req.setTimeout(15000,()=>req.destroy(new Error('安全解析后的连接超时')));
    req.on('error',reject);req.end();
  });
}
function recoverable(error){
  return [error,error?.cause].some(e=>e && (
    e.code==='ENOENT' && e.syscall==='getaddrinfo' ||
    /ERR_ADDRESS_INVALID|ERR_CERT_|ERR_NAME_NOT_RESOLVED|ERR_CONNECTION_(?:RESET|TIMED_OUT)|ENOTFOUND|EAI_AGAIN|ECONNRESET|ETIMEDOUT|SELF_SIGNED_CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE|CERT_HAS_EXPIRED|ERR_TLS_CERT_ALTNAME_INVALID/.test([e.message,e.code].join(' '))
  ));
}
function createDrawFetcher(primary,{request=requestResolved,now=Date.now}={}){
  let cached=null;
  let resolving=null;
  async function resolve(signal){
    if(cached&&cached.until>now())return cached.addresses;
    if(resolving)return resolving;
    resolving=(async()=>{
      let lastError;
      for(const endpoint of RESOLVERS){try{
        const dnsSignal=signal?AbortSignal.any([signal,AbortSignal.timeout(5000)]):AbortSignal.timeout(5000);
        const response=await primary(`${endpoint}?name=${HOST}&type=A`,{method:'GET',headers:{Accept:'application/dns-json'},redirect:'error',signal:dnsSignal});
        if(!response.ok)throw new Error('安全DNS暂不可用');
        if(Number(response.headers.get('content-length'))>65536)throw new Error('安全DNS响应过大');
        const reader=response.body.getReader(),chunks=[];let length=0;
        try{while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>65536)throw new Error('安全DNS响应过大');chunks.push(Buffer.from(value));}}finally{await reader.cancel().catch(()=>{});}
        const addresses=dnsAddresses(JSON.parse(Buffer.concat(chunks).toString('utf8')),HOST);
        cached={addresses,until:now()+60000};return addresses;
      }catch(error){lastError=error;if(signal?.aborted)throw error;}}
      throw lastError;
    })();
    try{return await resolving;}finally{resolving=null;}
  }
  return async(url,options={})=>{
    try{return await primary(url,options);}catch(error){
      const target=new URL(url);
      if(target.protocol!=='https:'||target.hostname!==HOST||target.port||target.username||target.password||target.pathname!=='/result'||target.search||options.method&&options.method!=='GET'||!recoverable(error)||options.signal?.aborted)throw error;
      try{return await request(url,options,await resolve(options.signal));}
      catch(fallback){throw new Error(`旧澳来源域名或证书异常，安全解析重试失败：${fallback.message}`,{cause:error});}
    }
  };
}
module.exports={createDrawFetcher,dnsAddresses,requestResolved};
