// Separate server-to-server test endpoint. Never embed bearer tokens into browser assets.
import {isSyntheticToken,matchesToken,readBearer} from './synthetic-bearer.mjs';
import {readDashboard} from './dashboard-read.mjs';
import {DashboardRate} from './dashboard-rate.mjs';
import {renderDashboardPage} from './dashboard-page.mjs';
const response=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
export default {
 async fetch(request,env){
  const u=new URL(request.url);
  if(env.DEV_DASHBOARD_MODE!=='synthetic'||!['/synthetic/dashboard','/synthetic/dashboard/page'].includes(u.pathname)||u.search)return response({status:'not-found'},404);
  if(request.method!=='GET')return response({status:'method-not-allowed'},405,{Allow:'GET'});
  const c=env.DEV_DASHBOARD_CONFIG;
  if(c?.synthetic!==true||!isSyntheticToken(c.token))return response({status:'unavailable'},503);
  try{
   const candidate=readBearer(request);
   if(!candidate||!await matchesToken(candidate,c.token))return response({status:'unauthorized'},401,{'WWW-Authenticate':'Bearer'});
   const db=env.DEV_DASHBOARD_DB,now=Date.now();
   const rate=new DashboardRate(db,{synthetic:true,accountId:c.accountId,policy:c.ratePolicy,channel:'api'});
   const marker=await db.prepare('SELECT account_id FROM dev_ledger_account WHERE singleton=1').first();
   if(marker?.account_id!==c.accountId)throw Error('Account scope unavailable');
   const quota=await rate.admit({bucket:'read',now});
   if(!quota.allowed)return response({status:'rate-limited'},429,{'Retry-After':String(quota.retryAfterSeconds)});
   const view=await readDashboard(db,{synthetic:true,accountId:c.accountId,now});
   if(u.pathname==='/synthetic/dashboard/page')return new Response(renderDashboardPage(view),{headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
    'Referrer-Policy':'no-referrer','X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
   }});
   return response(view);
  }catch{return response({status:'unavailable'},503);}
 }
};
