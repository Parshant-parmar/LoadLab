export function requireAuth(req,res,next) { if (!req.session?.userId) return res.status(401).json({error:'Authentication required'}); next(); }
export function sessionUser(req,res,next) { req.userId=req.session?.userId; next(); }
