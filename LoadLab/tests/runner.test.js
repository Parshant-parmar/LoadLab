import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Agent } from 'undici';
import { AdvancedRunner } from '../src/services/testService.js';

test('real local HTTP responses are measured, globally paced and cancellable',async t=>{
  const arrivals=[];
  const server=http.createServer((req,res)=>{arrivals.push(performance.now());if(req.url==='/slow'){setTimeout(()=>res.end('late'),2000);return;}res.writeHead(200,{'content-type':'text/plain'});res.end('hello');});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.closeAllConnections());t.after(()=>server.close());
  const base=`http://127.0.0.1:${server.address().port}`,agentFactory=()=>new Agent();
  const config={type:'controlled',method:'GET',users:3,duration:2,rampUp:0,interval:500,timeout:1000};
  const runner=new AdvancedRunner({url:base,addresses:[],config,agentFactory});const s=await runner.run();
  assert.ok(s.completed>=3);assert.equal(s.successful,s.completed);assert.equal(s.bytes,s.completed*5);
  for(let i=1;i<arrivals.length;i++)assert.ok(arrivals[i]-arrivals[i-1]>=430,`gap ${arrivals[i]-arrivals[i-1]} ms`);
  for(const type of ['controlled','benchmark']){const slow=new AdvancedRunner({url:base+'/slow',addresses:[],config:{...config,type,count:50,users:1,duration:5},agentFactory});const running=slow.run();await new Promise(resolve=>setTimeout(resolve,150));slow.stop();const cancelled=await running;assert.equal(cancelled.cancelled,1);assert.equal(cancelled.successful,0);assert.equal(cancelled.attempted,1);}
});
test('ramp-up, response completion and per-user interval constrain request starts',async()=>{const times=[],ends=[];const config={type:'controlled',method:'GET',users:1,duration:1.8,rampUp:1,interval:500,timeout:1000};const runner=new AdvancedRunner({url:'http://fixture.invalid',addresses:[],config,agentFactory:()=>({destroy:async()=>{}}),transport:async()=>{times.push(performance.now());await new Promise(r=>setTimeout(r,120));ends.push(performance.now());return {statusCode:200,body:(await import('node:stream')).Readable.from([])};}});const summary=await runner.run();assert.ok(summary.completed>=2);for(let i=1;i<times.length;i++)assert.ok(times[i]-ends[i-1]>=480);});
