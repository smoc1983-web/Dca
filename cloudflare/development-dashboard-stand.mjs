// Dedicated isolated dashboard entrypoint. No scheduled handler or production bindings.
// Access must be configured separately at the edge; the existing gateway is still synthetic.
import dashboard from './development-dashboard-browser.mjs';
import {standConfig} from './dashboard-stand-config.mjs';
const unavailable=()=>Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export default {async fetch(request,env){
 let c;
 try{c=await standConfig(env);}catch{return unavailable();}
 // Pass only the dedicated synthetic bindings, never the remaining environment.
 return dashboard.fetch(request,{DEV_BROWSER_MODE:'synthetic',DEV_BROWSER_CONFIG:c,
  DEV_BROWSER_DB:env.DEV_BROWSER_DB,DEV_BROWSER_MONITOR_DB:env.DEV_BROWSER_MONITOR_DB});
}};
