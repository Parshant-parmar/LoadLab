import { request } from 'undici';
import { performance } from 'node:perf_hooks';
import { safeTarget } from '../utils/security.js';
import { guardedAgent } from '../engine/loadEngine.js';
import { randomBytes } from 'node:crypto';

// Reservations are made synchronously before any network or database work.
const lastUser = new Map(), lastIp = new Map(), lastTarget = new Map();
let active = 0, lastGlobal = 0;
function reserve(user, ip, origin, now = Date.now()) {
  for (const map of [lastUser,lastIp,lastTarget]) for (const [key,time] of map) if (now-time>3600000) map.delete(key);
  if (active >= 2 || now-lastGlobal < 5000 || now-(lastUser.get(user)||0)<30000 || now-(lastIp.get(ip)||0)<30000 || now-(lastTarget.get(origin)||0)<60000) throw new Error('Quick check limit reached. Please wait before trying again.');
  active++;lastGlobal=now;lastUser.set(user,now);lastIp.set(ip,now);lastTarget.set(origin,now);
  return ()=>{active--;};
}
export async function quickCheck({url:raw,method='GET',count=1,user,ip}) {
  if (!['GET','HEAD'].includes(method) || !Number.isInteger(count) || count<1 || count>3) throw new Error('Choose GET or HEAD and one to three requests.');
  let origin; try { origin=new URL(raw).origin; } catch { throw new Error('Enter a valid website URL.'); }
  const release=reserve(user,ip,origin); let agent;
  try {
    const started=performance.now();const {url,addresses}=await safeTarget(raw);const dnsMs=performance.now()-started; agent=guardedAgent(addresses);const results=[];
    for(let i=0;i<count;i++){
      if(i)await new Promise(r=>setTimeout(r,1000));
      const start=performance.now();let status=null,bytes=0,ttfb=null,error=null;
      try{
        const response=await request(url,{method,dispatcher:agent,maxRedirections:0,signal:AbortSignal.timeout(10000),headers:{'accept-encoding':'identity'}});
        status=response.statusCode;ttfb=performance.now()-start;
        for await(const chunk of response.body){bytes+=chunk.length;if(bytes>1024*1024){response.body.destroy();throw new Error('Response exceeded the 1 MiB limit.');}}
      }catch(e){error=e.message==='Response exceeded the 1 MiB limit.'?e.message:'Request failed or timed out.';}
      const totalMs=performance.now()-start;results.push({status,bytes,ttfbMs:ttfb,totalMs,downloadMs:ttfb!==null&&!error?Math.max(0,totalMs-ttfb):null,error,success:!error&&status>=200&&status<300});
    }
    const times=results.map(x=>x.totalMs);
    return {url:url.href,method,count,results,dnsMs,averageMs:times.reduce((a,b)=>a+b,0)/times.length,minMs:Math.min(...times),maxMs:Math.max(...times),redirectsFollowed:0,limitations:'Server-side HTTP timings; redirects are not followed. TCP and TLS timings are unavailable. TTFB includes connection setup.'};
  } finally { if(agent)await agent.destroy();release(); }
}
// The only private destination is a fixed, locally hosted demonstration route.
// Neither the destination nor the authentication header can be supplied by users.
export const demoSecret=randomBytes(24).toString('hex');
export async function demoCheck({kind,user,ip,port}){
  if(!['ok','delay','error'].includes(kind))throw Error('Choose a demo response.');
  const release=reserve(user,ip,'loadlab-demo');const url=`http://127.0.0.1:${Number(port)}/_loadlab-demo/${kind}`;const start=performance.now();
  try{const response=await request(url,{method:'GET',headers:{'x-loadlab-demo':demoSecret},signal:AbortSignal.timeout(5000),maxRedirections:0});const ttfbMs=performance.now()-start;let bytes=0;for await(const c of response.body)bytes+=c.length;const totalMs=performance.now()-start;return {url:'LoadLab built-in demo / '+kind,method:'GET',count:1,results:[{status:response.statusCode,bytes,ttfbMs,totalMs,downloadMs:totalMs-ttfbMs,success:response.statusCode>=200&&response.statusCode<300}],averageMs:totalMs,minMs:totalMs,maxMs:totalMs,dnsMs:null,limitations:'Actual request to the built-in demo environment; not an independent production benchmark.'};}finally{release();}
}
