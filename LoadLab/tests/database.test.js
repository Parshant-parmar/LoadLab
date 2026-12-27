import test from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { acquireLease,releaseLease,recoverInterrupted } from '../src/services/testService.js';
import Test from '../src/models/Test.js';

test('MongoDB admits one concurrent test and recovers stale records', {skip:!process.env.TEST_MONGODB_URI},async()=>{
  await mongoose.connect(process.env.TEST_MONGODB_URI);
  try{
    const attempts=await Promise.allSettled([acquireLease(),acquireLease()]);assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);assert.equal(attempts.filter(x=>x.status==='rejected').length,1);
    const owner=attempts.find(x=>x.status==='fulfilled').value;
    const old=await Test.create({userId:new mongoose.Types.ObjectId(),status:'running',startedAt:new Date(Date.now()-300000)});
    await recoverInterrupted();assert.equal((await Test.findById(old.id)).status,'running');
    await releaseLease(owner);await recoverInterrupted();assert.equal((await Test.findById(old.id)).status,'interrupted');
  }finally{await mongoose.disconnect();}
});
