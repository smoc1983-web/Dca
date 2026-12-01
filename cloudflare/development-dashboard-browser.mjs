// Isolated browser rehearsal. Gateway is simulated; do not expose as a production login.
import {readBearer,matchesToken} from './synthetic-bearer.mjs';
import {validateSessionConfig,issueSession,verifySession,readSessionCookie,sessionCookie} from './dashboard-session.mjs';
import {readDashboard} from './dashboard-read.mjs';
import {readDashboardHealth} from './dashboard-health.mjs';
import {chartKey,readDashboardChart} from './dashboard-chart.mjs';
import {renderDashboardPage,renderHistoryPage,renderHealthPage,renderChartPage} from './dashboard-page.mjs';
import {historyOptions,readDashboardHistory} from './dashboard-history.mjs';
import {LedgerWriteValidation} from './trade-store.mjs';
import {DashboardRate} from './dashboard-rate.mjs';
const common={'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"};
const response=(status,code,extra={})=>Response.json({status},{status:code,headers:{...common,...extra}});
// Workerd can represent an empty POST as a non-null empty stream.
async function emptyBody(request){
 if(request.body===null)return true;
 const reader=request.body.getReader();
 try{
  // Fail closed on any bytes, or on an abnormal sequence of empty chunks.
  for(let i=0;i<8;i++){
   const {done,value}=await reader.read();
   if(done)return true;
   if(value?.byteLength!==0){await reader.cancel();return false;}
  }
  await reader.cancel();return false;
 }finally{reader.releaseLock();}
}
export default {
 async fetch(request,env){
  const u=new URL(request.url),path=u.pathname;
  const history=path==='/synthetic/browser/history',chart=path==='/synthetic/browser/chart';
  if(env.DEV_BROWSER_MODE!=='synthetic'||(!history&&!chart&&u.search)||!['/synthetic/browser/session','/synthetic/browser/page','/synthetic/browser/history','/synthetic/browser/health','/synthetic/browser/chart'].includes(path))return response('not-found',404);
  const issue=path.endsWith('/session');
  if(request.method!==(issue?'POST':'GET'))return response('method-not-allowed',405,{Allow:issue?'POST':'GET'});
  try{
   const c=await validateSessionConfig(env.DEV_BROWSER_CONFIG);
   if(u.origin!==c.origin)return response('not-found',404);
   const now=Date.now();
   async function quota(bucket){
    const marker=await env.DEV_BROWSER_DB.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
    if(marker?.account_id!==c.accountId)throw Error('Account scope unavailable');
    return new DashboardRate(env.DEV_BROWSER_DB,{synthetic:true,accountId:c.accountId,policy:c.ratePolicy}).admit({bucket,now});
   }
   if(issue){
    // Only trusted synthetic gateway can mint a session. No request account selection.
    const token=readBearer(request);
    if(!token||!await matchesToken(token,c.gatewayToken))return response('unauthorized',401);
    if(request.headers.has('Origin')||!await emptyBody(request))return response('invalid-request',400);
    const q=await quota('issue');
    if(!q.allowed)return response('rate-limited',429,{'Retry-After':String(q.retryAfterSeconds)});
    const cookie=sessionCookie(await issueSession(c,now),c.ttlSeconds);
    return new Response(null,{status:303,headers:{...common,'Set-Cookie':cookie,Location:'/synthetic/browser/page'}});
   }
   if(!await verifySession(c,readSessionCookie(request),now))return response('unauthorized',401);
   const q=await quota('read');
   if(!q.allowed)return response('rate-limited',429,{'Retry-After':String(q.retryAfterSeconds)});
   if(path==='/synthetic/browser/health'){
    const view=await readDashboardHealth(env.DEV_BROWSER_DB,env.DEV_BROWSER_MONITOR_DB,{synthetic:true,accountId:c.accountId,now,policy:c.healthPolicy});
    return new Response(renderHealthPage(view),{headers:{...common,'Content-Type':'text/html; charset=utf-8'}});
   }
   if(chart){
    try{
     const key=chartKey(u.searchParams);
     const series=c.chartFixtures?.[key]??null;
     const view=await readDashboardChart(env.DEV_BROWSER_DB,{synthetic:true,accountId:c.accountId,now,key,series});
     return new Response(renderChartPage(view),{headers:{...common,'Content-Type':'text/html; charset=utf-8'}});
    }catch(error){if(error instanceof LedgerWriteValidation)return response('invalid-chart',400);throw error;}
   }
   if(history){
    try{
     const options=historyOptions(u.searchParams);
     const view=await readDashboardHistory(env.DEV_BROWSER_DB,{synthetic:true,accountId:c.accountId,now,options});
     return new Response(renderHistoryPage(view),{headers:{...common,'Content-Type':'text/html; charset=utf-8'}});
    }catch(error){if(error instanceof LedgerWriteValidation)return response('invalid-page',400);throw error;}
   }
   const view=await readDashboard(env.DEV_BROWSER_DB,{synthetic:true,accountId:c.accountId,now});
   return new Response(renderDashboardPage(view),{headers:{...common,'Content-Type':'text/html; charset=utf-8'}});
  }catch{return response('unavailable',503);}
 }
};
