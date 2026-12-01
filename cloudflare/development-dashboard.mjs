// Separate server-to-server test endpoint. Never embed bearer tokens into browser assets.
import {isSyntheticToken,matchesToken,readBearer} from './synthetic-bearer.mjs';
import {readDashboard} from './dashboard-read.mjs';
const response=(data,status=200,extra={})=>Response.json(data,{status,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...extra}});
export default {
 async fetch(request,env){
  const u=new URL(request.url);
  if(env.DEV_DASHBOARD_MODE!=='synthetic'||u.pathname!=='/synthetic/dashboard'||u.search)return response({status:'not-found'},404);
  if(request.method!=='GET')return response({status:'method-not-allowed'},405,{Allow:'GET'});
  const c=env.DEV_DASHBOARD_CONFIG;
  if(c?.synthetic!==true||!isSyntheticToken(c.token))return response({status:'unavailable'},503);
  try{
   const candidate=readBearer(request);
   if(!candidate||!await matchesToken(candidate,c.token))return response({status:'unauthorized'},401,{'WWW-Authenticate':'Bearer'});
   const view=await readDashboard(env.DEV_DASHBOARD_DB,{synthetic:true,accountId:c.accountId,now:Date.now()});
   return response(view);
  }catch{return response({status:'unavailable'},503);}
 }
};
