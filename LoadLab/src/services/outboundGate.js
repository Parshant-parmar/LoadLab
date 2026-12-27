// A short, bounded reservation for ownership probes; advanced tests have a
// separate database-backed lease. A single Render instance is required.
import { LIMITS } from '../config/limits.js';
const recent=new Map();let inFlight=0,lastGlobal=0;
export function reserveVerification(origin,now=Date.now()){
  for(const [key,time] of recent)if(now-time>LIMITS.quickTargetIntervalMs)recent.delete(key);
  if(inFlight>=LIMITS.verificationConcurrent||now-lastGlobal<LIMITS.verificationGlobalIntervalMs||now-(recent.get(origin)||0)<LIMITS.verificationTargetIntervalMs)throw Error('Verification rate limit reached. Please wait before trying again.');
  lastGlobal=now;recent.set(origin,now);inFlight++;
  return ()=>{inFlight--;};
}
