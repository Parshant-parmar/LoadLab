// A short, bounded reservation for ownership probes; advanced tests have a
// separate database-backed lease. A single Render instance is required.
const recent=new Map();let inFlight=0,lastGlobal=0;
export function reserveVerification(origin,now=Date.now()){
  for(const [key,time] of recent)if(now-time>60000)recent.delete(key);
  if(inFlight>=2||now-lastGlobal<1000||now-(recent.get(origin)||0)<5000)throw Error('Verification rate limit reached. Please wait before trying again.');
  lastGlobal=now;recent.set(origin,now);inFlight++;
  return ()=>{inFlight--;};
}
