import mongoose from 'mongoose';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { request } from 'undici';
import Test from '../models/Test.js';
import Target from '../models/Target.js';
import { safeTarget } from '../utils/security.js';
import { guardedAgent } from '../engine/loadEngine.js';
import { Metrics } from '../engine/metrics.js';
import { verifyTarget } from './verificationService.js';

// One database lease globally makes admission atomic across service instances. A lease
// lasts longer than the longest test and is never reused after its deadline.
const Lease=mongoose.models.TestLease || mongoose.model('TestLease',new mongoose.Schema({_id:String,owner:String,expiresAt:Date,nextAllowed:Date},{versionKey:false}));
const jobs=new Map();
export function validate(input) {
  if(!['benchmark','controlled'].includes(input.type))throw Error('Choose a supported test type.');
  const type=input.type==='benchmark'?'benchmark':'controlled';
  const config={type,targetId:String(input.targetId||''),method:input.method,users:Number(input.users),duration:Number(input.duration),rampUp:Number(input.rampUp||0),interval:Number(input.interval),timeout:Number(input.timeout),count:Number(input.count)};
  if(!['GET','HEAD'].includes(config.method))throw Error('Only GET and HEAD are supported.');
  if(type==='benchmark') { if(![50,100].includes(config.count))throw Error('Choose 50 or 100 benchmark requests.');config.users=1;config.duration=180;config.rampUp=0;config.interval=1000;config.timeout=5000; }
  else if(!Number.isInteger(config.users)||config.users<1||config.users>4||!Number.isInteger(config.duration)||config.duration<1||config.duration>120||!Number.isInteger(config.rampUp)||config.rampUp<0||config.rampUp>config.duration||!Number.isInteger(config.interval)||config.interval<500||config.interval>10000||!Number.isInteger(config.timeout)||config.timeout<500||config.timeout>10000)throw Error('The test settings exceed the allowed limits.');
  return config;
}
export async function acquireLease(now=new Date()) {
  const owner=randomUUID(), expiresAt=new Date(+now+240000);
  try {await Lease.findOneAndUpdate({_id:'advanced',expiresAt:{$lte:now},$or:[{nextAllowed:{$lte:now}},{nextAllowed:{$exists:false}}]},{$set:{owner,expiresAt}},{upsert:true,returnDocument:'after'});return owner;}catch(e){if(e.code===11000)throw Error('Another test is running or the cooldown is active.');throw e;}
}
export async function releaseLease(owner,cooldown=true){await Lease.updateOne({_id:'advanced',owner},{$set:{expiresAt:new Date(),nextAllowed:new Date(Date.now()+(cooldown?30000:0))},$unset:{owner:1}});}

export class AdvancedRunner {
  constructor({url,addresses,config,onTick,transport=request,agentFactory=guardedAgent,authorize=async()=>true}){this.url=url;this.config=config;this.onTick=onTick;this.transport=transport;this.agent=agentFactory(addresses);this.authorize=authorize;this.authorizationLost=false;this.autoStopReason=null;this.controller=new AbortController();this.metrics=new Metrics();this.results=[];this.nextSlot=0;this.lastDispatch=-Infinity;this.end=0;}
  stop(){this.controller.abort();}
  async run(){const start=performance.now();this.metrics.started=start;this.end=start+this.config.duration*1000;const users=this.config.users;let active=0;let previousCompleted=0;const timer=setInterval(()=>{const snapshot=this.metrics.snapshot(active);snapshot.currentRps=snapshot.completed-previousCompleted;previousCompleted=snapshot.completed;this.onTick?.(snapshot,this.results);},1000);
    const worker=async id=>{while(!this.controller.signal.aborted&&performance.now()<this.end){if(this.config.rampUp&&id>=Math.max(1,Math.ceil(users*(performance.now()-start)/(this.config.rampUp*1000)))){try{await delay(100,undefined,{signal:this.controller.signal});}catch{}continue;}
      if(!await this.authorize()){this.authorizationLost=true;this.autoStopReason='Target authorization was revoked or expired.';this.stop();break;}
      if(this.controller.signal.aborted)break;
      // Slot assignment is synchronous, so concurrent workers share one 2 RPS limiter.
      if(this.metrics.attempted>= (this.config.type==='benchmark'?this.config.count:200))break;
      const now=performance.now(), slot=Math.max(now,this.nextSlot);this.nextSlot=slot+500;
      try{await delay(Math.max(0,slot-now),undefined,{signal:this.controller.signal});}catch{break;}
      if(this.controller.signal.aborted||performance.now()>=this.end||this.metrics.attempted >= (this.config.type==='benchmark'?this.config.count:200))break;
      // Recheck actual dispatch times: delayed event-loop timers must not burst.
      while(!this.controller.signal.aborted){const gap=this.lastDispatch+500-performance.now();if(gap<=0){this.lastDispatch=performance.now();break;}try{await delay(gap,undefined,{signal:this.controller.signal});}catch{break;}}
      if(this.controller.signal.aborted||performance.now()>=this.end||this.metrics.attempted >= (this.config.type==='benchmark'?this.config.count:200))break;
      this.metrics.attempted++;this.metrics.inProgress++;active++;const begin=performance.now();let status=null,bytes=0,error=null,cancelled=false;
      try{const signal=AbortSignal.any([this.controller.signal,AbortSignal.timeout(this.config.timeout)]);const response=await this.transport(this.url,{method:this.config.method,dispatcher:this.agent,maxRedirections:0,signal,headers:{'accept-encoding':'identity'}});status=response.statusCode;for await(const chunk of response.body){bytes+=chunk.length;if(bytes>1024*1024){response.body.destroy();throw Error('Response exceeded 1 MiB.');}}}catch(e){cancelled=this.controller.signal.aborted;error=cancelled?null:(e.message==='Response exceeded 1 MiB.'?e.message:'Network failure or timeout');}
      const duration=performance.now()-begin,ok=!error&&!cancelled&&status>=200&&status<300;this.metrics.record({ok,status,duration:cancelled?undefined:duration,bytes,error,cancelled});this.results.push({status,bytes,duration:cancelled?null:duration,success:ok,cancelled,error});active--;
      if(!cancelled&&([401,403,429].includes(status)||(this.metrics.failed>=10&&this.metrics.failed/(this.metrics.completed-this.metrics.cancelled)>=0.5))){this.autoStopReason=[401,403,429].includes(status)?`Target returned HTTP ${status}.`:'At least ten requests failed and the error rate reached 50%.';this.stop();break;}
      if(this.config.type==='benchmark'||this.config.interval>500){try{await delay(this.config.interval,undefined,{signal:this.controller.signal});}catch{break;}}
    }};
    try{const outcomes=await Promise.allSettled(Array.from({length:users},(_,i)=>worker(i).catch(e=>{this.stop();throw e;})));const failed=outcomes.find(x=>x.status==='rejected');if(failed)throw failed.reason;}finally{clearInterval(timer);await this.agent.destroy();}
    const summary=this.metrics.snapshot(0);summary.results=this.results;summary.autoStopReason=this.autoStopReason;summary.sampleWarning=this.metrics.latencies.length<100?'Tail percentiles are sensitive to small samples.':null;return summary;
  }
}

export async function startTest(userId,input,io) {
  const config=validate(input);const owner=await acquireLease();let test;
  try{const target=await Target.findOne({_id:config.targetId,userId,expiresAt:{$gt:new Date()}});if(!target)throw Error('Choose an unexpired verified target.');await verifyTarget(target,target.verificationMethod||'file');const {url,addresses}=await safeTarget(target.url);config.url=url.href;
    test=await Test.create({userId,targetId:target.id,type:config.type,name:String(input.name|| (config.type==='benchmark'?'Performance benchmark':'Controlled test')).slice(0,80),config,status:'running',startedAt:new Date()});
    const series=[];let lastSave=0;const runner=new AdvancedRunner({url:url.href,addresses,config,authorize:async()=>!!(await Target.exists({_id:target.id,userId,token:target.token,expiresAt:{$gt:new Date()}})),onTick:(metrics,results)=>{const point={at:Date.now(),avg:metrics.avg,rps:metrics.currentRps,activeUsers:metrics.activeUsers,errorRate:metrics.errorRate};series.push(point);if(series.length>200)series.shift();io.to(`test:${test.id}`).emit('test:update',{id:test.id,status:'running',metrics,series:point,results});if(Date.now()-lastSave>5000){lastSave=Date.now();Test.updateOne({_id:test.id,status:'running'},{$set:{summary:{...metrics,results},series}}).catch(()=>{});}}});
    jobs.set(test.id,{runner,userId:String(userId)});
    setImmediate(async()=>{try{test.summary=await runner.run();test.status=runner.autoStopReason?'automatically_stopped':runner.controller.signal.aborted?'cancelled':config.type==='benchmark'&&test.summary.attempted<config.count?'automatically_stopped':'completed';}catch{test.status='failed';test.summary={...runner.metrics.snapshot(),results:runner.results};}finally{test.series=series;test.completedAt=new Date();try{await test.save();io.to(`test:${test.id}`).emit('test:complete',{id:test.id,status:test.status,summary:test.summary});}finally{jobs.delete(test.id);await releaseLease(owner);}}});
    return test;
  }catch(e){await releaseLease(owner,false);throw e;}
}
export async function stopTest(userId,id){const job=jobs.get(id);if(!job||job.userId!==String(userId))throw Error('Active test not found.');job.runner.stop();}
export function activeSnapshot(userId,id){const j=jobs.get(id);return j&&j.userId===String(userId)?{metrics:j.runner.metrics.snapshot(),results:j.runner.results}:null;}
export function stopAll(){for(const {runner} of jobs.values())runner.stop();}
export async function waitForJobs(){while(jobs.size)await delay(50);}
export async function recoverInterrupted(){const lease=await Lease.findById('advanced');if(lease?.expiresAt && lease.expiresAt>new Date())return;await Test.updateMany({status:{$in:['running','queued']},startedAt:{$lt:new Date(Date.now()-240000)}},{$set:{status:'interrupted',completedAt:new Date()}});}
