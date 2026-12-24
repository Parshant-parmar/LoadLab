import { Agent, request } from 'undici';
import dns from 'node:dns';
import { Metrics } from './metrics.js';
import { LIMITS } from '../config/limits.js';
import { isPublicIp } from '../utils/security.js';

const pause=ms=>new Promise(r=>setTimeout(r,ms));
// The lookup is repeated at connection time and rejects an address not approved at validation time.
export function guardedAgent(approved) { return new Agent({connect:{lookup(host,opts,cb){ dns.lookup(host,{all:true,verbatim:true},(err,rows)=>{if(err)return cb(err);const hit=rows.find(x=>approved.includes(x.address)&&isPublicIp(x.address)); if(!hit)return cb(new Error('DNS address is no longer authorized')); cb(null,hit.address,hit.family);});}}}); }
export class LoadEngine {
  constructor({url,config,onTick}) { this.url=url;this.config=config;this.onTick=onTick;this.abort=new AbortController();this.metrics=new Metrics();this.running=false;this.agent=null; }
  async run(approvedAddresses) { this.running=true;this.agent=guardedAgent(approvedAddresses);const end=Date.now()+this.config.duration*1000; const users=this.config.mode==='baseline'?1:this.config.users;let active=0;const tick=setInterval(()=>this.onTick?.(this.metrics.snapshot(active)),1000); const worker=async(id)=>{active++;while(this.running&&Date.now()<end&&this.metrics.attempted<LIMITS.maxRequests){ const desired=this.config.mode==='ramp' ? Math.max(1,Math.ceil(this.config.users*Math.min(1,(Date.now()-(end-this.config.duration*1000))/(this.config.rampUp*1000||1)))) : users;if(id>=desired){await pause(100);continue;}await this.one();await pause(this.config.interval);}active--;}; await Promise.all([...Array(users)].map((_,i)=>worker(i)));clearInterval(tick);this.running=false;await this.agent.close();const final=this.metrics.snapshot(0);this.onTick?.(final);return final; }
  async one(){this.metrics.attempted++;this.metrics.inProgress++;const start=performance.now();try {const r=await request(this.url,{method:this.config.method,headers:this.config.headers,body:this.config.body||undefined,signal:this.abort.signal,dispatcher:this.agent,headersTimeout:this.config.timeout,bodyTimeout:this.config.timeout,maxRedirections:0});let bytes=0;for await(const chunk of r.body){bytes+=chunk.length;if(bytes>LIMITS.maxResponseBytes){this.abortRequestOnly();break;}}this.metrics.record({ok:r.statusCode>=200&&r.statusCode<300,status:r.statusCode,duration:performance.now()-start,bytes});}catch(e){const cancelled=this.abort.signal.aborted;this.metrics.record({cancelled,error:cancelled?undefined:(e.code||e.name||'REQUEST_ERROR'),duration:cancelled?undefined:performance.now()-start});}}
  abortRequestOnly(){} stop(){this.running=false;this.abort.abort();}
}
