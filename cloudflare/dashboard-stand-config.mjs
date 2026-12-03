import {validateSessionConfig} from './dashboard-session.mjs';
export const STAND_ACCOUNT='dca800-dashboard-test';
const allowed=new Set(['synthetic','accountId','ownerId','origin','signingKey','gatewayToken','ttlSeconds','settingsEnabled','settingsTtlMs','modelLevelsEnabled','ratePolicy','healthPolicy']);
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
