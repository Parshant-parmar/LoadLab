import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { verifyTarget,hasVerificationMeta,verificationInstructions } from '../src/services/verificationService.js';
import { AdvancedRunner,validate } from '../src/services/testService.js';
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
test('advanced configuration enforces budgets and safe methods',()=>{
  assert.throws(()=>validate({type:'benchmark',method:'POST',count:50}));
  assert.throws(()=>validate({type:'benchmark',method:'GET',count:1000}));
  assert.throws(()=>validate({type:'controlled',method:'GET',users:5,duration:10,rampUp:0,interval:500,timeout:5000}));
  const c=validate({type:'benchmark',method:'GET',count:50});assert.equal(c.users,1);assert.equal(c.interval,1000);
});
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
