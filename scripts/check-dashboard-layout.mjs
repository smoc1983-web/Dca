// Real Chromium layout test on synthetic SSR fixtures, no exchange or server credentials.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {projectChart} from '../cloudflare/dashboard-chart.mjs';
import {renderDashboardPage,renderChartPage,renderSettingsPage} from '../cloudflare/dashboard-page.mjs';
import {projectDashboard} from '../cloudflare/dashboard-read.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const now=Date.UTC(2026,11,1);
const empty=projectDashboard({now,cash:{opening:null,observation:null,revision:0},ledger:{revision:0,executions:[],cycles:[]},budget:{state:null},summary:null});
const filled=structuredClone(empty);
filled.balances={allocatedCapital:'800',held:'520.05078125',internalAvailable:'279.94921875',conservativeNewCash:'0',activeReservations:1,maxCycles:1,deficit:'0',remainingReserve:'481.01178125',reconciled:false,observation:{at:now-86400000,free:'760.961',locked:'0',freshness:'stale'}};
filled.positions={total:2,shown:2,rows:[{source:'manual',symbol:'ADAUSDT',tf:'5m',quantity:'0.4',averageEntry:'97.5',cost:'39.039',realizedPnl:'0',completedDca:1,nextDca:{number:2,price:'89.3'},calculatedTp:'98.48',lastExecutionAt:now-60000},{source:'model',symbol:'TRXUSDT',tf:'15m',quantity:'0.123456789012345678901234',averageEntry:'0.123456789012345678901234',cost:'0.015241578750190519',realizedPnl:'0',lastExecutionAt:now-120000}]};
const screenshots=process.env.DASHBOARD_SCREENSHOTS;
if(screenshots)mkdirSync(screenshots,{recursive:true});
const browser=await chromium.launch({headless:true});
try{
 for(const width of [320,360,393,768,1280]){
  const context=await browser.newContext({viewport:{width,height:900},isMobile:width<768,hasTouch:width<768,deviceScaleFactor:1});
  let outbound=0;await context.route('**/*',route=>{outbound++;return route.abort();});
  const page=await context.newPage();
  for(const [name,v] of [['empty',empty],['filled',filled]]){
   await page.setContent(renderDashboardPage(v),{waitUntil:'load'});
   assert.equal(await page.title(),'DCA800 — тестовая панель');
   assert.equal(await page.locator('h1').innerText(),'DCA800');
   const geometry=await page.evaluate(()=>{
    const grid=document.querySelector('.grid'),p=document.querySelector('#positions .positions');
    const table=document.querySelector('.tablewrap');
    return {viewport:document.documentElement.clientWidth,scroll:document.documentElement.scrollWidth,
     body:document.body.scrollWidth,grid:grid?getComputedStyle(grid).gridTemplateColumns.split(' ').length:0,
     positions:p?getComputedStyle(p).gridTemplateColumns.split(' ').length:0,
     tableWidth:table?.clientWidth,tableScroll:table?.scrollWidth};
   });
   assert.ok(geometry.scroll<=geometry.viewport+1&&geometry.body<=geometry.viewport+1,JSON.stringify({width,name,geometry}));
   assert.ok(geometry.tableWidth<=geometry.viewport,JSON.stringify(geometry));
   assert.equal(await page.locator('tbody tr').count(),11);
   assert.ok(await page.getByText('Рейтинг устарел.',{exact:true}).isVisible());
   if(name==='filled'){
    assert.equal(geometry.grid,width<=340?1:width<=700?2:4);
    assert.equal(geometry.positions,width<=700?1:2);
    assert.ok(await page.getByText('DCA2 · 89.3 USDT',{exact:true}).isVisible());
    assert.ok(await page.getByText('Сверка не пройдена: остаток не подтверждён.',{exact:true}).isVisible());
   }else assert.ok(await page.getByText('Бюджет не настроен. Данные отсутствуют.',{exact:true}).isVisible());
   await page.locator('nav a[href="#rating"]').click();
   assert.equal(await page.evaluate(()=>location.hash),'#rating');
   if(screenshots){await page.evaluate(()=>scrollTo(0,0));await page.screenshot({path:join(screenshots,width+'-'+name+'.png'),fullPage:true});}
   console.log('DASHBOARD_LAYOUT',width,name,JSON.stringify(geometry));
  }
  const chart=projectChart({key:'ADAUSDT:5m',now,ledger:{revision:0,executions:[],cycles:[]},summary:null,series:{synthetic:true,key:'ADAUSDT:5m',candles:[{time:now-600000,open:'100',high:'102',low:'98',close:'101'},{time:now-300000,open:'101',high:'103',low:'99',close:'100'}]}});
  await page.setContent(renderChartPage(chart));assert.equal(await page.locator('svg').count(),1);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1));
  assert.equal(await page.locator('nav[aria-label="Торговые пары"] a').count(),11);
  if(screenshots)await page.screenshot({path:join(screenshots,width+'-chart.png'),fullPage:true});
  // Fulfill a same-origin fixture in Chromium: native form navigation and submitted fields,
  // not a claim that the real gateway or database is exercised by this layout test.
  const origin='https://dashboard-layout.fixture',csrf='a'.repeat(64),code='b'.repeat(32);
  const preview={code,expiresAt:now+60000,preview:{previousCapital:'800',proposedCapital:'1000',after:{held:'520.05078125',deficit:'0'},unchangedFreeCash:'279.94921875',afterCash:{conservativeNewCash:'0'},nextPlan:{total:'650.0634765625'},reasons:['CASH_RECONCILIATION_REQUIRED']}};
  const submissions=[];
  let loggedOut=false;
  await context.route(origin+'/**',async route=>{
   const request=route.request(),path=new URL(request.url()).pathname;
   let html;
   if(request.method()==='GET'&&path==='/synthetic/browser/page'){
    if(loggedOut)return route.fulfill({status:401,contentType:'text/html; charset=utf-8',body:'<h1>Сессия завершена</h1>'});
    html=renderDashboardPage(filled,{settingsEnabled:true,csrf});
   }
   else if(request.method()==='GET'&&path==='/synthetic/browser/settings')html=renderSettingsPage({csrf,capital:'800'});
   else if(request.method()==='POST'){
    const form=Object.fromEntries(new URLSearchParams(request.postData()??''));
    submissions.push({path,form});
    if(path==='/synthetic/browser/settings'&&form.action==='preview')html=renderSettingsPage({csrf,capital:'800',preview});
    else if(path==='/synthetic/browser/settings'&&form.action==='confirm')html=renderSettingsPage({csrf,capital:'1000',message:'Выделенный капитал обновлён'});
    // Playwright routes only the first request in a redirect chain. Keep the
    // mock response terminal; the actual 303 + cookie revocation is tested in D1.
    else if(path==='/synthetic/browser/logout'){loggedOut=true;html='<h1>Выход выполнен</h1><a href="/synthetic/browser/page">Главная</a>';}
   }
   if(!html)return route.fulfill({status:404,body:'not found'});
   return route.fulfill({status:200,contentType:'text/html; charset=utf-8',headers:{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'"},body:html});
  });
  async function checkControls(name){
   const result=await page.evaluate(()=>{
    const w=document.documentElement.clientWidth;
    const controls=[...document.querySelectorAll('button,input:not([type=hidden])')].map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,height:r.height};});
    return {w,scroll:document.documentElement.scrollWidth,controls};
   });
   assert.ok(result.scroll<=result.w+1,JSON.stringify({width,name,result}));
   assert.ok(result.controls.length>0&&result.controls.every(r=>r.left>=-1&&r.right<=result.w+1&&r.height>=43),JSON.stringify({width,name,result}));
  }
  await page.goto(origin+'/synthetic/browser/page');
  await checkControls('browser-home');
  await page.getByRole('link',{name:'Торговый депозит'}).click();
  await page.waitForURL(origin+'/synthetic/browser/settings');
  await checkControls('settings');
  assert.equal(await page.getByRole('button',{name:'Подтвердить изменение'}).count(),0);
  assert.equal(await page.getByLabel('Новая сумма USDT').getAttribute('inputmode'),'decimal');
  if(screenshots)await page.screenshot({path:join(screenshots,width+'-settings.png'),fullPage:true});
  await page.getByRole('button',{name:'Предварительный расчёт'}).click();
  assert.equal(submissions.length,0); // required input blocks empty form
  await page.getByLabel('Новая сумма USDT').fill('1000');
  await page.getByRole('button',{name:'Предварительный расчёт'}).click();
  await page.getByRole('heading',{name:'Проверка изменения'}).waitFor();
  assert.deepEqual(submissions,[{path:'/synthetic/browser/settings',form:{csrf,action:'preview',value:'1000'}}]);
  await checkControls('preview');
  assert.ok(await page.getByText('CASH_RECONCILIATION_REQUIRED',{exact:false}).isVisible());
  if(screenshots)await page.screenshot({path:join(screenshots,width+'-settings-preview.png'),fullPage:true});
  await page.getByRole('button',{name:'Подтвердить изменение'}).click();
  await page.getByRole('status').waitFor();
  assert.deepEqual(submissions[1],{path:'/synthetic/browser/settings',form:{csrf,action:'confirm',value:code}});
  assert.equal(await page.getByRole('heading',{name:'Текущий капитал: 1000 USDT'}).count(),1);
  assert.equal(await page.getByRole('button',{name:'Подтвердить изменение'}).count(),0);
  await page.getByRole('link',{name:'Главная'}).click();
  await page.getByRole('button',{name:'Выйти'}).click();
  await page.getByRole('heading',{name:'Выход выполнен'}).waitFor();
  assert.deepEqual(submissions[2],{path:'/synthetic/browser/logout',form:{csrf}});
  const denied=await page.goto(origin+'/synthetic/browser/page');
  assert.equal(denied.status(),401);
  await page.getByRole('heading',{name:'Сессия завершена'}).waitFor();
  assert.equal(submissions.length,3);
  assert.equal(outbound,0);
  console.log('DASHBOARD_SETTINGS_LAYOUT',width,'native preview, confirmation and logout passed');
  await context.close();
 }
}finally{await browser.close();}
