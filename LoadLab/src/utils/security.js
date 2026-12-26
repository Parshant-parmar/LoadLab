import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const token = () => crypto.randomBytes(24).toString('hex');
export const hashPassword = (password, salt = crypto.randomBytes(16).toString('hex')) => `${salt}:${crypto.scryptSync(password, salt, 64).toString('hex')}`;
export function verifyPassword(password, stored) {
  const [salt, digest] = String(stored).split(':');
  if (!salt || !/^[0-9a-f]{128}$/i.test(digest || '')) return false;
  return crypto.timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(hashPassword(password, salt).split(':')[1], 'hex'));
}

const blocked4 = new net.BlockList();
for (const [address, prefix] of [['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]]) blocked4.addSubnet(address,prefix,'ipv4');
const global6 = new net.BlockList(); global6.addSubnet('2000::',3,'ipv6');
const blocked6 = new net.BlockList();
for (const [address,prefix] of [['2001::',23],['2001:db8::',32],['2002::',16],['3fff::',20]]) blocked6.addSubnet(address,prefix,'ipv6');
export function isPublicIp(ip) {
  const family = net.isIP(ip);
  if (family === 4) return !blocked4.check(ip,'ipv4');
  if (family === 6) return global6.check(ip,'ipv6') && !blocked6.check(ip,'ipv6');
  return false;
}
export async function withTimeout(promise,ms=5000){let timer;try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('DNS resolution timed out.')),ms);timer.unref?.();})]);}finally{clearTimeout(timer);}}
export async function safeTarget(raw, lookup = dns.lookup) {
  if (typeof raw !== 'string' || raw.length > 2048) throw new Error('Enter a valid website URL.');
  let url; try { url = new URL(raw); } catch { throw new Error('Enter a valid website URL.'); }
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password) throw new Error('Only HTTP(S) URLs without credentials are allowed.');
  if (url.port && !['80','443'].includes(url.port)) throw new Error('Only ports 80 and 443 are supported.');
  const hostname = url.hostname.replace(/^\[|\]$/g,'').toLowerCase();
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || !hostname.includes('.') || net.isIP(hostname)) throw new Error('Enter a public domain name.');
  let entries; try { entries = await withTimeout(lookup(hostname,{all:true,verbatim:true})); } catch { throw new Error('The domain could not be resolved.'); }
  if (!Array.isArray(entries) || !entries.length || entries.some(x => !x || !isPublicIp(x.address) || net.isIP(x.address) !== x.family)) throw new Error('The domain resolves to an unsafe address.');
  return {url, addresses:entries.map(({address,family})=>({address,family}))};
}

// Node asks for either one address or an array when autoSelectFamily is enabled.
// Returning the wrong callback shape causes ERR_INVALID_IP_ADDRESS (undefined).
export function pinnedLookup(addresses) {
  const approved = addresses.map(x => typeof x === 'string' ? {address:x,family:net.isIP(x)} : x);
  if (!approved.length || approved.some(x=>!isPublicIp(x.address) || net.isIP(x.address)!==x.family)) throw new Error('Unsafe resolved address.');
  return (_hostname, options, callback) => {
    const family = typeof options === 'number' ? options : options?.family;
    const candidates = family ? approved.filter(x=>x.family===family) : approved;
    if (!candidates.length) return callback(Object.assign(new Error('No approved address in requested family'),{code:'ENOTFOUND'}));
    if (options?.all) return callback(null,candidates.map(x=>({...x})));
    return callback(null,candidates[0].address,candidates[0].family);
  };
}
