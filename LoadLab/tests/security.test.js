import test from 'node:test';
import assert from 'node:assert/strict';
import { isPublicIp, pinnedLookup, safeTarget } from '../src/utils/security.js';

test('lookup honors Node autoSelectFamily array and single-address callbacks', async () => {
  const lookup = pinnedLookup([{address:'8.8.8.8',family:4},{address:'2606:4700:4700::1111',family:6}]);
  const all = await new Promise((resolve,reject)=>lookup('example.com',{all:true},(err,rows)=>err?reject(err):resolve(rows)));
  assert.deepEqual(all,[{address:'8.8.8.8',family:4},{address:'2606:4700:4700::1111',family:6}]);
  await new Promise((resolve,reject)=>lookup('example.com',{family:4},(err,address,family)=>{if(err)return reject(err);assert.equal(address,'8.8.8.8');assert.equal(family,4);resolve();}));
});
test('rejects special and mapped addresses',()=>{for(const ip of ['::ffff:127.0.0.1','::ffff:8.8.8.8','2001:db8::1','2002::1','192.0.2.1','198.18.0.1','garbage'])assert.equal(isPublicIp(ip),false,ip);});
test('rejects unsafe and mixed DNS answers, URL credentials, IP literals and unsafe ports',async()=>{const lookup=async()=>[{address:'8.8.8.8',family:4},{address:'127.0.0.1',family:4}];for(const url of ['http://example.com','http://user:pass@example.com','http://127.1','http://example.com:8080'])await assert.rejects(()=>safeTarget(url,lookup));});
test('connection lookup is pinned to pre-approved addresses and never falls back to DNS',async()=>{const lookup=pinnedLookup([{address:'8.8.8.8',family:4}]);const rows=await new Promise((resolve,reject)=>lookup('rebinding.example',{all:true},(e,r)=>e?reject(e):resolve(r)));assert.deepEqual(rows,[{address:'8.8.8.8',family:4}]);assert.throws(()=>pinnedLookup([{address:'127.0.0.1',family:4}]));await assert.rejects(()=>new Promise((resolve,reject)=>lookup('rebinding.example',{family:6},(e,address)=>e?reject(e):resolve(address))),/No approved address/);});
