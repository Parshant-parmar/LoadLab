import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {io} from 'socket.io-client';

test('local account, demo, report ownership and CSRF integration', {skip:!process.env.TEST_APP_URL},async()=>{
  const base=process.env.TEST_APP_URL,headers={'content-type':'application/json',origin:base};
  async function register(){const response=await fetch(base+'/api/auth/register',{method:'POST',headers,body:JSON.stringify({email:`${randomUUID()}@example.invalid`,password:'local-test-password'})});assert.equal(response.status,201);return response.headers.get('set-cookie').split(';')[0];}
  const a=await register(),b=await register();
  const noOrigin=await fetch(base+'/api/demo',{method:'POST',headers:{'content-type':'application/json',cookie:a},body:'{}'});assert.equal(noOrigin.status,403);
  const crossOrigin=await fetch(base+'/api/auth/login',{method:'POST',headers:{...headers,origin:'https://attacker.example'},body:JSON.stringify({email:'test@example.invalid',password:'bad-password'})});assert.equal(crossOrigin.status,403);
  const demo=await fetch(base+'/api/demo',{method:'POST',headers:{...headers,cookie:a},body:JSON.stringify({kind:'ok'})});assert.equal(demo.status,201);const report=await demo.json();assert.equal(report.summary.results[0].status,200);assert.ok(report.summary.results[0].bytes>0);
  const own=await fetch(base+`/api/tests/${report._id}`,{headers:{cookie:a}});assert.equal(own.status,200);
  const other=await fetch(base+`/api/tests/${report._id}`,{headers:{cookie:b}});assert.equal(other.status,404);
  const first=io(base,{extraHeaders:{cookie:a},transports:['websocket'],reconnection:false});const second=io(base,{extraHeaders:{cookie:b},transports:['websocket'],reconnection:false});
  try{await Promise.all([first,second].map(socket=>new Promise((resolve,reject)=>{socket.on('connect',resolve);socket.on('connect_error',reject);})));const allowed=new Promise(resolve=>first.once('test:snapshot',resolve));let forbidden=false;second.on('test:snapshot',()=>{forbidden=true;});first.emit('test:subscribe',report._id);second.emit('test:subscribe',report._id);assert.equal((await allowed).test._id,report._id);await new Promise(resolve=>setTimeout(resolve,250));assert.equal(forbidden,false);}finally{first.disconnect();second.disconnect();}
  const foreign=io(base,{extraHeaders:{cookie:a,origin:'https://attacker.example'},transports:['websocket'],reconnection:false});try{const rejected=await new Promise(resolve=>{foreign.on('connect',()=>resolve(false));foreign.on('connect_error',()=>resolve(true));});assert.equal(rejected,true);}finally{foreign.disconnect();}
  const bad=await fetch(base+'/api/tests',{method:'POST',headers:{...headers,cookie:b},body:JSON.stringify({type:'benchmark',method:'GET',count:50,targetId:'000000000000000000000000'})});assert.equal(bad.status,400);
  const del=await fetch(base+`/api/tests/${report._id}`,{method:'DELETE',headers:{...headers,cookie:a}});assert.equal(del.status,204);
});
