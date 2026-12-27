import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { request } from 'undici';
import Test from '../models/Test.js';
import Target from '../models/Target.js';
import { safeTarget } from '../utils/security.js';
import { guardedAgent } from '../engine/loadEngine.js';
import { Metrics,intervalRate } from '../engine/metrics.js';
import { verifyTarget } from './verificationService.js';
import { LIMITS } from '../config/limits.js';

// One database lease globally makes admission atomic across service instances. A lease
// lasts longer than the longest test and is never reused after its deadline.
const Lease=mongoose.models.TestLease || mongoose.model('TestLease',new mongoose.Schema({_id:String,owner:String,expiresAt:Date,nextAllowed:Date},{versionKey:false}));
const jobs=new Map();
export function desiredUsers(users,rampUpSeconds,elapsedMs){return rampUpSeconds?Math.min(users,Math.max(1,Math.ceil(users*Math.max(0,elapsedMs)/(rampUpSeconds*1000)))):users;}
export function validate(input) {
  if(!['benchmark','controlled'].includes(input.type))throw Error('Choose a supported test type.');
  const type=input.type==='benchmark'?'benchmark':'controlled';
  const config={type,targetId:String(input.targetId||''),method:input.method,users:Number(input.users),duration:Number(input.duration),rampUp:Number(input.rampUp||0),interval:Number(input.interval),timeout:Number(input.timeout),count:Number(input.count)};
  if(!['GET','HEAD'].includes(config.method))throw Error('Only GET and HEAD are supported.');
  if(type==='benchmark') { if(!LIMITS.benchmarkCounts.includes(config.count))throw Error('Choose 50 or 100 benchmark requests.');config.users=1;config.duration=LIMITS.maxBenchmarkDurationSeconds;config.rampUp=0;config.interval=LIMITS.benchmarkIntervalMs;config.timeout=LIMITS.benchmarkTimeoutMs; }
  else if(!Number.isInteger(config.users)||config.users<1||config.users>LIMITS.maxVUsers||!Number.isInteger(config.duration)||config.duration<1||config.duration>LIMITS.maxControlledDurationSeconds||!Number.isInteger(config.rampUp)||config.rampUp<0||config.rampUp>config.duration||!Number.isInteger(config.interval)||config.interval<LIMITS.minIntervalMs||config.interval>LIMITS.maxIntervalMs||!Number.isInteger(config.timeout)||config.timeout<LIMITS.minTimeoutMs||config.timeout>LIMITS.maxTimeoutMs)throw Error('The test settings exceed the allowed limits.');
  return config;
}
export async function acquireLease(now=new Date()) {
  const owner=randomUUID(), expiresAt=new Date(+now+LIMITS.leaseMs);
  try {await Lease.findOneAndUpdate({_id:'advanced',expiresAt:{$lte:now},$or:[{nextAllowed:{$lte:now}},{nextAllowed:{$exists:false}}]},{$set:{owner,expiresAt}},{upsert:true,returnDocument:'after'});return owner;}catch(e){if(e.code===11000)throw Error('Another test is running or the cooldown is active.');throw e;}
}
export async function releaseLease(owner,cooldown=true){await Lease.updateOne({_id:'advanced',owner},{$set:{expiresAt:new Date(),nextAllowed:new Date(Date.now()+(cooldown?LIMITS.advancedCooldownMs:0))},$unset:{owner:1}});}

export class AdvancedRunner {
  constructor({url,addresses,config,onTick,transport=request,agentFactory=guardedAgent,authorize=async()=>true}){this.url=url;this.config=config;this.onTick=onTick;this.transport=transport;this.agent=agentFactory(addresses);this.authorize=authorize;this.authorizationLost=false;this.autoStopReason=null;this.controller=new AbortController();this.metrics=new Metrics();this.results=[];this.nextSlot=0;this.lastDispatch=-Infinity;this.end=0;}
  stop(){this.controller.abort();}
  async run(){const start=performance.now();this.metrics.started=start;this.end=start+this.config.duration*1000;const users=this.config.users,activeUsers=new Set();this.activeUsers=activeUsers;let previousCompleted=0,previousTick=start;const timer=setInterval(()=>{const now=performance.now(),snapshot=this.metrics.snapshot(activeUsers.size),finished=snapshot.completed-snapshot.cancelled;snapshot.currentRps=intervalRate(previousCompleted,finished,now-previousTick);previousCompleted=finished;previousTick=now;this.latestSnapshot=snapshot;this.onTick?.(snapshot,this.results);},1000);
    const worker=async id=>{while(!this.controller.signal.aborted&&performance.now()<this.end){if(id>=desiredUsers(users,this.config.rampUp,performance.now()-start)){try{await delay(100,undefined,{signal:this.controller.signal});}catch{}continue;}
      activeUsers.add(id);if(!await this.authorize()){this.authorizationLost=true;this.autoStopReason='Target authorization was revoked or expired.';this.stop();break;}
      if(this.controller.signal.aborted)break;
      // Slot assignment is synchronous, so concurrent workers share one 2 RPS limiter.
      if(this.metrics.attempted>= (this.config.type==='benchmark'?this.config.count:LIMITS.maxControlledRequests))break;
      const now=performance.now(), slot=Math.max(now,this.nextSlot);this.nextSlot=slot+LIMITS.globalAdvancedDispatchIntervalMs;
      try{await delay(Math.max(0,slot-now),undefined,{signal:this.controller.signal});}catch{break;}
      if(this.controller.signal.aborted||performance.now()>=this.end||this.metrics.attempted >= (this.config.type==='benchmark'?this.config.count:LIMITS.maxControlledRequests))break;
      // Recheck actual dispatch times: delayed event-loop timers must not burst.
      while(!this.controller.signal.aborted){const gap=this.lastDispatch+LIMITS.globalAdvancedDispatchIntervalMs-performance.now();if(gap<=0){this.lastDispatch=performance.now();break;}try{await delay(gap,undefined,{signal:this.controller.signal});}catch{break;}}
      if(this.controller.signal.aborted||performance.now()>=this.end||this.metrics.attempted >= (this.config.type==='benchmark'?this.config.count:LIMITS.maxControlledRequests))break;
      this.metrics.attempted++;this.metrics.inProgress++;const begin=performance.now();let status=null,bytes=0,error=null,cancelled=false,ttfbMs=null;
      try{const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(this.config.timeout)]);const response=await this.transport(this.url,{method:this.config.method,dispatcher:this.agent,maxRedirections:0,signal,headers:{'accept-encoding':'identity'}});ttfbMs=performance.now()-begin;status=response.statusCode;for await(const chunk of response.body){bytes+=chunk.length;if(bytes>LIMITS.maxResponseBytes){response.body.destroy();throw Error('Response exceeded 1 MiB.');}}}catch(e){cancelled=this.controller.signal.aborted;error=cancelled?null:(e.message==='Response exceeded 1 MiB.'?e.message:'Network failure or timeout');}
      const duration=performance.now()-begin,ok=!error&&!cancelled&&status>=200&&status<300;this.metrics.record({ok,status,duration:cancelled?undefined:duration,bytes,error,cancelled});this.results.push({status,bytes,duration:cancelled?null:duration,ttfbMs,downloadMs:ttfbMs!==null&&!error&&!cancelled?Math.max(0,duration-ttfbMs):null,success:ok,cancelled,error});
      if(!cancelled&&([401,403,429].includes(status)||(this.metrics.failed>=LIMITS.errorStopMinimum&&this.metrics.failed/(this.metrics.completed-this.metrics.cancelled)>=LIMITS.errorStopFraction))){this.autoStopReason=[401,403,429].includes(status)?`Target returned HTTP ${status}.`:`At least ${LIMITS.errorStopMinimum} requests failed and the error rate reached ${LIMITS.errorStopFraction*100}%.`;this.stop();break;}
      if(this.metrics.attempted >= (this.config.type==='benchmark'?this.config.count:LIMITS.maxControlledRequests))break;
      try{await delay(this.config.interval,undefined,{signal:this.controller.signal});}catch{break;}
    }};
    try{const outcomes=await Promise.allSettled(Array.from({length:users},(_,i)=>worker(i).catch(e=>{this.stop();throw e;}).finally(()=>activeUsers.delete(i))));const failed=outcomes.find(x=>x.status==='rejected');if(failed)throw failed.reason;}finally{clearInterval(timer);await this.agent.destroy();}
    const summary=this.metrics.snapshot(0);summary.results=this.results;summary.autoStopReason=this.autoStopReason;summary.sampleWarning=this.metrics.latencies.length<100?'Tail percentiles are sensitive to small samples.':null;return summary;
  }
}

export async function startTest(userId,input,io) {
  const config=validate(input);const owner=await acquireLease();let test;
  try{const target=await Target.findOne({_id:config.targetId,userId,expiresAt:{$gt:new Date()}});if(!target)throw Error('Choose an unexpired verified target.');await verifyTarget(target,target.verificationMethod||'file');const dnsStart=performance.now();const {url,addresses}=await safeTarget(target.url);config.url=url.href;config.dnsMs=performance.now()-dnsStart;
    test=await Test.create({userId,targetId:target.id,type:config.type,name:String(input.name|| (config.type==='benchmark'?'Performance benchmark':'Controlled test')).slice(0,80),config,status:'running',startedAt:new Date()});
    const series=[];let lastSave=0;const runner=new AdvancedRunner({url:url.href,addresses,config,authorize:async()=>!!(await Target.exists({_id:target.id,userId,token:target.token,expiresAt:{$gt:new Date()}})),onTick:(metrics,results)=>{const point={at:Date.now(),avg:metrics.avg,rps:metrics.currentRps,activeUsers:metrics.activeUsers,errorRate:metrics.errorRate};series.push(point);if(series.length>LIMITS.maxControlledRequests)series.shift();io.to(`test:${test.id}`).emit('test:update',{id:test.id,type:config.type,status:'running',metrics,series:point,results});if(Date.now()-lastSave>LIMITS.snapshotIntervalMs){lastSave=Date.now();Test.updateOne({_id:test.id,status:'running'},{$set:{summary:{...metrics,results},series}}).catch(()=>{});}}});
    jobs.set(test.id,{runner,userId:String(userId)});
    setImmediate(async()=>{try{test.summary=await runner.run();test.status=runner.autoStopReason?'automatically_stopped':runner.controller.signal.aborted?'cancelled':config.type==='benchmark'&&test.summary.attempted<config.count?'automatically_stopped':'completed';}catch{test.status='failed';test.summary={...runner.metrics.snapshot(),results:runner.results};}finally{test.summary.dnsMs=config.dnsMs;test.series=series;test.completedAt=new Date();try{await test.save();io.to(`test:${test.id}`).emit('test:complete',{id:test.id,type:config.type,status:test.status,summary:test.summary});}finally{jobs.delete(test.id);await releaseLease(owner);}}});
    return test;
  }catch(e){await releaseLease(owner,false);throw e;}
}
export async function stopTest(userId,id){const job=jobs.get(id);if(!job||job.userId!==String(userId))throw Error('Active test not found.');job.runner.stop();}
export function activeSnapshot(userId,id){const j=jobs.get(id);return j&&j.userId===String(userId)?{metrics:{...j.runner.metrics.snapshot(j.runner.activeUsers?.size||0),currentRps:j.runner.latestSnapshot?.currentRps??null},results:j.runner.results}:null;}
export function stopAll(){for(const {runner} of jobs.values())runner.stop();}
export async function waitForJobs(){while(jobs.size)await delay(50);}
export async function recoverInterrupted(){const lease=await Lease.findById('advanced');if(lease?.expiresAt && lease.expiresAt>new Date())return;const cutoff=new Date(Date.now()-LIMITS.leaseMs);await Test.updateMany({status:{$in:['running','queued']},$or:[{startedAt:{$lt:cutoff}},{startedAt:null,createdAt:{$lt:cutoff}}]},{$set:{status:'interrupted',completedAt:new Date()}});}
