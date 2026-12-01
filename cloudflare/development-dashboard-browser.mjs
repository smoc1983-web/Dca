// Isolated browser rehearsal. Gateway is simulated; do not expose as a production login.
import {readBearer,matchesToken} from './synthetic-bearer.mjs';
import {validateSessionConfig,issueSession,verifySession,readSessionCookie,sessionCookie} from './dashboard-session.mjs';
import {readDashboard} from './dashboard-read.mjs';
import {renderDashboardPage} from './dashboard-page.mjs';
const common={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
const response=(status,code,extra={})=>Response.json({status},{status:code,headers:{...common,...extra}});
export default {
 async fetch(request,env){
  const u=new URL(request.url),path=u.pathname;
  if(env.DEV_BROWSER_MODE!=='synthetic'||u.search||!['/synthetic/browser/session','/synthetic/browser/page'].includes(path))return response('not-found',404);
  const issue=path.endsWith('/session');
  if(request.method!==(issue?'POST':'GET'))return response('method-not-allowed',405,{Allow:issue?'POST':'GET'});
  try{
   const c=await validateSessionConfig(env.DEV_BROWSER_CONFIG);
   if(u.origin!==c.origin)return response('not-found',404);
   const now=Date.now();
   if(issue){
    // Only trusted synthetic gateway can mint a session. No request account selection.
    const token=readBearer(request);
    if(!token||!await matchesToken(token,c.gatewayToken))return response('unauthorized',401);
    if(request.body!==null||request.headers.has('Origin'))return response('invalid-request',400);
    const marker=await env.DEV_BROWSER_DB.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
    if(marker?.account_id!==c.accountId)return response('unavailable',503);
    const cookie=sessionCookie(await issueSession(c,now),c.ttlSeconds);
    return new Response(null,{status:303,headers:{...common,'Set-Cookie':cookie,Location:'/synthetic/browser/page'}});
   }
   if(!await verifySession(c,readSessionCookie(request),now))return response('unauthorized',401);
   const view=await readDashboard(env.DEV_BROWSER_DB,{synthetic:true,accountId:c.accountId,now});
   return new Response(renderDashboardPage(view),{headers:{...common,'Content-Type':'text/html; charset=utf-8'}});
  }catch{return response('unavailable',503);}
 }
};
