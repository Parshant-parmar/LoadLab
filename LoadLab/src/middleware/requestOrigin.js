// Browser write requests must come from the same origin that received them.
// The Host header is used directly; forwarded host headers are not trusted.
export function isSameOriginRequest({origin,protocol,host}) {
  if(typeof origin!=='string'||typeof host!=='string'||!['http','https'].includes(protocol))return false;
  if(!/^(?:\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::\d{1,5})?$/i.test(host))return false;
  try {
    const received=new URL(origin);
    if(received.origin!==origin||received.username||received.password)return false;
    return received.origin===new URL(`${protocol}://${host}`).origin;
  } catch {return false;}
}
export function requireSameOrigin(req,res,next) {
  if(['GET','HEAD','OPTIONS'].includes(req.method))return next();
  if(!isSameOriginRequest({origin:req.get('Origin'),protocol:req.protocol,host:req.get('host')}))return res.status(403).json({error:'Request origin is not allowed.'});
  next();
}
