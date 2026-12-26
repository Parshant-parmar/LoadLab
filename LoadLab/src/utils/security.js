import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';

export const token=()=>crypto.randomBytes(24).toString('hex');
export const hashPassword=(password,salt=crypto.randomBytes(16).toString('hex'))=>{ const digest=crypto.scryptSync(password,salt,64).toString('hex'); return `${salt}:${digest}`; };
export const verifyPassword=(password,stored)=>{ const [salt,digest]=stored.split(':'); return crypto.timingSafeEqual(Buffer.from(digest,'hex'),Buffer.from(hashPassword(password,salt).split(':')[1],'hex')); };
export function isPublicIp(ip) { if (net.isIP(ip)===4) { const p=ip.split('.').map(Number); return !(p[0]===10||p[0]===127||p[0]===0||p[0]===169&&p[1]===254||p[0]===192&&p[1]===168||p[0]===172&&p[1]>=16&&p[1]<=31||p[0]>=224||p[0]===100&&p[1]>=64&&p[1]<=127); } const v=ip.toLowerCase(); return !(v==='::1'||v==='::'||v.startsWith('fe80:')||v.startsWith('fc')||v.startsWith('fd')||v.startsWith('::ffff:127.')||v.startsWith('::ffff:10.')||v.startsWith('::ffff:192.168.')); }
export async function safeTarget(raw) { let u; try {u=new URL(raw);}catch {throw new Error('Invalid URL');} if (!['http:','https:'].includes(u.protocol)||u.username||u.password) throw new Error('Only credential-free HTTP(S) URLs are allowed'); if (u.hostname==='localhost'||u.hostname.endsWith('.local')) throw new Error('Local targets are blocked'); const entries=await dns.lookup(u.hostname,{all:true,verbatim:true}); if (!entries.length||entries.some(x=>!isPublicIp(x.address))) throw new Error('Target resolves to a private or reserved address'); return {url:u,addresses:entries.map(x=>x.address)}; }
