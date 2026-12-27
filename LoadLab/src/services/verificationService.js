import dns from 'node:dns/promises';
import { request } from 'undici';
import { parse } from 'parse5';
import { safeTarget,withTimeout } from '../utils/security.js';
import { guardedAgent } from '../engine/loadEngine.js';
import { reserveVerification } from './outboundGate.js';
import { LIMITS } from '../config/limits.js';

export const verificationInstructions = target => ({
  file: {url: `${target.url}/.well-known/loadlab-verification.txt`, value:target.token},
  dns: {name:`_loadlab-verification.${target.hostname}`, value:`loadlab-verification=${target.token}`},
  meta: {url:`${target.url}/`, value:`<meta name="loadlab-verification" content="${target.token}">`}
});

export function hasVerificationMeta(html,token) {
  const root=parse(html);
  function visit(node) {
    if (node.tagName==='meta') {
      const attrs=Object.fromEntries((node.attrs||[]).map(a=>[a.name,a.value]));
      if (attrs.name?.toLowerCase()==='loadlab-verification' && attrs.content===token) return true;
    }
    return (node.childNodes||[]).some(visit);
  }
  // Metadata outside the document head is not proof that a real tag was published.
  const head=root.childNodes?.find(x=>x.tagName==='html')?.childNodes?.find(x=>x.tagName==='head');
  return !!head && visit(head);
}

export async function verifyTarget(target,method,{resolveTxt=dns.resolveTxt,resolveTarget=safeTarget,send=request,agentFactory=guardedAgent,reserve=reserveVerification}={}) {
  if (!['file','dns','meta'].includes(method)) throw new Error('Choose a supported verification method.');
  const release=reserve(target.url);
  try {
  const {url,addresses}=await resolveTarget(target.url);
  if (url.origin!==target.url) throw new Error('Target origin does not match the verification record.');
  if (method==='dns') {
    let records;try {records=await withTimeout(resolveTxt(`_loadlab-verification.${url.hostname}`));}catch {throw new Error('DNS verification record not found.');}
    if (!records.some(parts=>parts.join('')===`loadlab-verification=${target.token}`)) throw new Error('DNS verification token does not match.');
    return;
  }
  const agent=agentFactory(addresses);
  try {
    const path=method==='file'?'/.well-known/loadlab-verification.txt':'/';
    const response=await send(new URL(path,url),{dispatcher:agent,maxRedirections:0,signal:AbortSignal.timeout(LIMITS.verificationTimeoutMs),headers:{'accept-encoding':'identity'}});
    if(response.statusCode!==200){response.body.destroy();throw new Error(method==='file'?'Verification file not found.':'Verification page not found.');}
    const encoding=response.headers['content-encoding'];
    if(encoding && encoding.toLowerCase()!=='identity'){response.body.destroy();throw new Error('Verification response must not be compressed.');}
    let size=0;const chunks=[];for await(const chunk of response.body){size+=chunk.length;if(size>(method==='file'?LIMITS.verificationFileBytes:LIMITS.verificationHtmlBytes)){response.body.destroy();throw new Error('Verification response is too large.');}chunks.push(chunk);}
    const body=Buffer.concat(chunks).toString('utf8');
    if(method==='file' && body.trim()!==target.token)throw new Error('Verification file token does not match.');
    if(method==='meta' && !hasVerificationMeta(body,target.token))throw new Error('Verification meta tag was not found.');
  } finally {await agent.destroy();}
  } finally {release();}
}
