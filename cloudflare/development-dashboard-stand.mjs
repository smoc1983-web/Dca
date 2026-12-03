// Dedicated isolated dashboard entrypoint. No scheduled handler or production bindings.
// Access must be configured separately at the edge; the existing gateway is still synthetic.
import dashboard from './development-dashboard-browser.mjs';
import {validateSessionConfig} from './dashboard-session.mjs';
export const STAND_ACCOUNT='dca800-dashboard-test';
const allowed=new Set(['synthetic','accountId','ownerId','origin','signingKey','gatewayToken','ttlSeconds','settingsEnabled','settingsTtlMs','modelLevelsEnabled','ratePolicy','healthPolicy']);
const unavailable=()=>Response.json({status:'unavailable'},{status:503,headers:{'Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",'X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'}});
export async function standConfig(env){
 if(env.DEV_BROWSER_STAND!=='isolated-dashboard-v1'||env.DEV_BROWSER_MODE!=='synthetic'||
    typeof env.DEV_BROWSER_CONFIG_JSON!=='string'||env.DEV_BROWSER_CONFIG_JSON.length>8192||
    !env.DEV_BROWSER_DB||!env.DEV_BROWSER_MONITOR_DB||env.DEV_BROWSER_DB===env.DEV_BROWSER_MONITOR_DB)
  throw Error('Isolated stand configuration required');
 const c=JSON.parse(env.DEV_BROWSER_CONFIG_JSON);
 if(!c||Object.keys(c).some(k=>!allowed.has(k))||c.accountId!==STAND_ACCOUNT||
    c.origin!==env.DEV_BROWSER_ORIGIN||typeof c.settingsEnabled!=='boolean'||typeof c.modelLevelsEnabled!=='boolean')
  throw Error('Isolated dashboard identity required');
 return validateSessionConfig(c);
}
export default {async fetch(request,env){
 let c;
 try{c=await standConfig(env);}catch{return unavailable();}
 // Pass only the dedicated synthetic bindings, never the remaining environment.
 return dashboard.fetch(request,{DEV_BROWSER_MODE:'synthetic',DEV_BROWSER_CONFIG:c,
  DEV_BROWSER_DB:env.DEV_BROWSER_DB,DEV_BROWSER_MONITOR_DB:env.DEV_BROWSER_MONITOR_DB});
}};
