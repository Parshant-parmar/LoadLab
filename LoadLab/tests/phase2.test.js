import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { verifyTarget,hasVerificationMeta,verificationInstructions } from '../src/services/verificationService.js';
import { AdvancedRunner,validate,desiredUsers } from '../src/services/testService.js';
import { reportCsv,compareReports } from '../src/services/reportService.js';

const target={url:'https://example.com',hostname:'example.com',token:'a'.repeat(48)};
const resolveTarget=async()=>({url:new URL(target.url),addresses:[{address:'8.8.8.8',family:4}]});
const agentFactory=()=>({destroy:async()=>{}});
const reserve=()=>()=>{};
const send=body=>async()=>({statusCode:200,headers:{},body:Readable.from([Buffer.from(body)])});
test('file, DNS TXT, and meta verification require exact tokens',async()=>{
  await verifyTarget(target,'file',{resolveTarget,agentFactory,reserve,send:send(target.token+'\n')});
  await verifyTarget(target,'dns',{resolveTarget,reserve,resolveTxt:async()=>[['loadlab-verification=',target.token]]});
  await verifyTarget(target,'meta',{resolveTarget,agentFactory,reserve,send:send(`<head><meta name="loadlab-verification" content="${target.token}"></head>`)});
  await assert.rejects(()=>verifyTarget(target,'file',{resolveTarget,agentFactory,reserve,send:send('prefix'+target.token)}),/does not match/);
  await assert.rejects(()=>verifyTarget(target,'dns',{resolveTarget,reserve,resolveTxt:async()=>[['wrong']]}),/does not match/);
  assert.equal(hasVerificationMeta(`<!-- <meta name="loadlab-verification" content="${target.token}"> -->`,target.token),false);
  assert.equal(verificationInstructions(target).dns.name,'_loadlab-verification.example.com');
});
test('verification rejects redirects and oversized files',async()=>{
  await assert.rejects(()=>verifyTarget(target,'file',{resolveTarget,agentFactory,reserve,send:async()=>({statusCode:302,body:Readable.from([])})}),/not found/);
  await assert.rejects(()=>verifyTarget(target,'file',{resolveTarget,agentFactory,reserve,send:send('x'.repeat(9000))}),/too large/);
});
test('verification is tied to the exact origin',async()=>{for(const other of ['https://other.example.com','http://example.com','https://example.com:8443'])await assert.rejects(()=>verifyTarget(target,'file',{reserve,resolveTarget:async()=>({url:new URL(other),addresses:[]}),agentFactory,send:send(target.token)}),/origin does not match/);});
test('advanced configuration enforces budgets and safe methods',()=>{
  assert.throws(()=>validate({type:'benchmark',method:'POST',count:50}));
  assert.throws(()=>validate({type:'benchmark',method:'GET',count:1000}));
  assert.throws(()=>validate({type:'controlled',method:'GET',users:5,duration:10,rampUp:0,interval:500,timeout:5000}));
  const c=validate({type:'benchmark',method:'GET',count:50,url:'http://127.0.0.1/'});assert.equal(c.users,1);assert.equal(c.interval,1000);assert.equal(c.url,undefined);
});
test('ramp-up has deterministic bounded concurrency steps',()=>{assert.equal(desiredUsers(2,10,0),1);assert.equal(desiredUsers(2,10,5000),1);assert.equal(desiredUsers(2,10,5001),2);assert.equal(desiredUsers(4,10,20000),4);assert.equal(desiredUsers(4,0,0),4);});
test('runner measures actual completed responses and stops scheduling on cancellation',async()=>{
  let count=0;const config={type:'benchmark',method:'GET',count:3,users:1,duration:4,rampUp:0,interval:10,timeout:500};
  const runner=new AdvancedRunner({url:'https://example.com',addresses:[],config,agentFactory,transport:async()=>{count++;return {statusCode:200,body:Readable.from([Buffer.from('hello')])};}});
  const summary=await runner.run();assert.equal(count,3);assert.equal(summary.completed,3);assert.equal(summary.bytes,15);assert.equal(summary.successful,3);assert.equal(summary.results.length,3);
  const second=new AdvancedRunner({url:'https://example.com',addresses:[],config,agentFactory,transport:async()=>{throw Error('not expected');}});second.stop();const cancelled=await second.run();assert.equal(cancelled.attempted,0);
});
test('advanced runner stops when the target returns a rate-limit response',async()=>{
  let count=0;const config={type:'controlled',method:'GET',users:1,duration:4,rampUp:0,interval:500,timeout:500};
  const runner=new AdvancedRunner({url:'https://example.com',addresses:[],config,agentFactory,transport:async()=>{count++;return {statusCode:429,body:Readable.from([])};}});
  const summary=await runner.run();assert.equal(count,1);assert.equal(summary.failed,1);assert.match(summary.autoStopReason,/429/);
});
test('advanced runner stops after authorization is revoked',async()=>{
  let checks=0,requests=0;const config={type:'controlled',method:'GET',users:1,duration:3,rampUp:0,interval:500,timeout:500};
  const runner=new AdvancedRunner({url:'https://example.com',addresses:[],config,agentFactory,authorize:async()=>++checks===1,transport:async()=>{requests++;return {statusCode:200,body:Readable.from([])};}});
  const summary=await runner.run();assert.equal(requests,1);assert.match(summary.autoStopReason,/revoked/);
});
test('advanced runner records an oversized response as failure',async()=>{
  const config={type:'benchmark',method:'GET',count:1,users:1,duration:3,rampUp:0,interval:1,timeout:1000};
  const runner=new AdvancedRunner({url:'https://example.com',addresses:[],config,agentFactory,transport:async()=>({statusCode:200,body:Readable.from([Buffer.alloc(1048577)])})});
  const summary=await runner.run();assert.equal(summary.failed,1);assert.match(summary.results[0].error,/exceeded/);assert.equal(summary.successful,0);
});
test('CSV prefixes spreadsheet formulas and comparisons handle zero',()=>{
  assert.match(reportCsv({name:'=1+1',config:{url:'https://example.com'},summary:{results:[{status:200,duration:5}]}}),/"'=1\+1"/);
  const x=compareReports({summary:{avg:0},config:{method:'GET'}},{summary:{avg:3},config:{method:'HEAD'}});assert.equal(x.metrics.avg.percent,null);assert.equal(x.metrics.avg.difference,3);assert.equal(x.differences[0].field,'method');
});
test('exports preserve measured request details for every test type',()=>{for(const type of ['quick','benchmark','controlled']){const report={name:'Test',type,status:'cancelled',startedAt:new Date('2026-01-02T03:04:05.000Z'),config:{url:'https://example.com',method:'GET'},summary:{avg:12.5,completed:2,cancelled:1,results:[{status:200,duration:12.5,ttfbMs:4,downloadMs:8.5,bytes:42,success:true},{cancelled:true,bytes:7}]}};const csv=reportCsv(report);assert.match(csv,/2026-01-02T03:04:05\.000Z/);assert.match(csv,/"average_ms","12\.5"/);assert.match(csv,/"cancelled"/);assert.match(csv,/"42"/);assert.match(csv,/"ttfb_ms"/);}});
test('quick-check comparisons derive error rate from non-cancelled outcomes',()=>{const a={type:'quick',config:{},summary:{results:[{success:true},{success:false},{cancelled:true}]}},b={type:'quick',config:{},summary:{results:[{success:true}]}};const result=compareReports(a,b);assert.equal(result.metrics.errorRate.first,50);assert.equal(result.metrics.errorRate.second,0);assert.equal(result.metrics.completed.first,3);});
