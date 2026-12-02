// Offline device preview. No backend, network, real authentication or trading.
import {renderDashboardPage,renderHistoryPage,renderHealthPage,renderChartPage,renderSettingsPage} from '../cloudflare/dashboard-page.mjs';
import {ACTIVE_KEYS} from '../cloudflare/active-watchlist.mjs';
import {ARCHIVE_ROWS,ARCHIVE_START,ARCHIVE_END,ARCHIVE_VERIFIED} from '../cloudflare/telegram-rating-archive.mjs';
import {writeFileSync} from 'node:fs';
function build(){
 const now=Date.UTC(2026,11,1),csrf='a'.repeat(64),code='b'.repeat(32);
 const stat={open:1,closed:0,executions:1,realizedPnl:'0',feesQuote:'0.039'};
 const home={version:'synthetic-dashboard-v1',synthetic:true,readOnly:true,tradeAuthorized:false,observedAt:now,revisions:{budget:3,ledger:2,cash:2},
 balances:{allocatedCapital:'800',held:'520.05078125',internalAvailable:'279.94921875',conservativeNewCash:'0',activeReservations:1,maxCycles:1,deficit:'0',remainingReserve:'481.01178125',reconciled:false,observation:{at:now-86400000,free:'760.961',locked:'0',freshness:'stale'}},
 positions:{total:2,shown:2,rows:[{source:'manual',symbol:'ADAUSDT',tf:'5m',quantity:'0.4',averageEntry:'97.5',cost:'39.039',realizedPnl:'0',completedDca:1,nextDca:{number:2,price:'89.3'},calculatedTp:'100.43',lastExecutionAt:now-60000},{source:'model',symbol:'TRXUSDT',tf:'15m',quantity:'125',averageEntry:'0.2',cost:'25',realizedPnl:'0',lastExecutionAt:now-120000}]},
 statistics:{manual:stat,model:{...stat,feesQuote:'0.025'}},rating:{start:ARCHIVE_START,endExclusive:ARCHIVE_END,verifiedAt:ARCHIVE_VERIFIED,freshness:'stale',rows:ARCHIVE_ROWS}};
 const updated=JSON.parse(JSON.stringify(home));updated.balances.allocatedCapital='1000';updated.balances.internalAvailable='479.94921875';updated.revisions.budget=4;
 const history={version:'synthetic-dashboard-history-v1',synthetic:true,readOnly:true,revision:2,limit:1,rows:[{version:2,source:'manual',symbol:'ADAUSDT',tf:'5m',time:now-60000,side:'buy',price:'95',quantity:'0.2',notional:'19',fee:'0.019',feeAsset:'USDT',feeQuote:'0.019',dca:1}],next:{before:2,revision:2}};
 const historyNext={...history,rows:[{...history.rows[0],version:1,source:'model',symbol:'TRXUSDT',tf:'15m',price:'0.2',quantity:'125',notional:'25',fee:'0.025',feeQuote:'0.025',dca:0}],next:null};
 const health={version:'synthetic-dashboard-health-v1',synthetic:true,readOnly:true,observedAt:now,windowMs:86400000,health:{status:'degraded',mode:'shadow',checks:['active-models-missing','candles-overdue','delivery-needs-review'],lastSuccessAt:now-60000,lastMarketAt:now-60000,failures:2,active:11,missing:1,delayed:1,unreadable:0,queue:{pending:3,sending:1,uncertain:1},held:2,daily:{expected:true,status:'pending'}},sources:{status:'available',rows:[{source:'binance-vision',ok:100,errors:3,rateLimited:3,restricted:0,lastAt:now-60000},{source:'telegram',ok:7,errors:1,rateLimited:0,restricted:0,lastAt:now-60000}]},delivery:{status:'available',needsReview:true,counts:{pending:3,sending:1,uncertain:1,delivered:7}}};
 const preview={code,expiresAt:now+60000,preview:{previousCapital:'800',proposedCapital:'1000',after:{held:'520.05078125',deficit:'0'},unchangedFreeCash:'279.94921875',afterCash:{conservativeNewCash:'0'},nextPlan:{total:'650.0634765625'},reasons:['CASH_RECONCILIATION_REQUIRED']}};
 const chartBase={version:'synthetic-dashboard-chart-v1',synthetic:true,readOnly:true,now,revision:2,market:{status:'unavailable',candles:[],lastCloseAt:null,source:null},cycles:[],total:0};
 const chart={...chartBase,key:'ADAUSDT:5m',market:{status:'available',lastCloseAt:now,source:'synthetic-fixture',candles:[{time:now-600000,open:'100',high:'102',low:'98',close:'101'},{time:now-300000,open:'101',high:'103',low:'94',close:'95'}]},modelState:{status:'open',observedAt:now,revision:7,quantity:'0.4',average:'97.5',startSignal:'100',lastEntry:'95',completedDca:1,nextDca:{number:2,price:'89.3'},tp:'100.43'}};
 const views={home:renderDashboardPage(home,{settingsEnabled:true,csrf}),home1000:renderDashboardPage(updated,{settingsEnabled:true,csrf}),history:renderHistoryPage(history),'history-next':renderHistoryPage(historyNext),health:renderHealthPage(health),settings:renderSettingsPage({csrf,capital:'800'}),preview:renderSettingsPage({csrf,capital:'800',preview}),confirmed:renderSettingsPage({csrf,capital:'1000',message:'Демонстрационное изменение: только в памяти этой страницы.'})};
 for(const key of ACTIVE_KEYS)views['chart-'+key]=renderChartPage(key===chart.key?chart:{...chartBase,key,modelState:{status:'missing'}});
 const css=views.home.match(/<style>([\s\S]*?)<\/style>/)[1];
 const rewrite=html=>html.match(/<body>([\s\S]*?)<\/body>/)[1]
 .replace(/href="\/synthetic\/browser\/chart\?key=([^"]+)"/g,(_,k)=>'href="#chart-'+decodeURIComponent(k)+'"')
 .replace(/href="\/synthetic\/browser\/history\?[^"]+"/g,'href="#history-next"')
 .replace(/href="\/synthetic\/browser\/(page|history|health|chart|settings)"/g,(_,p)=>'href="#'+({page:'home',chart:'chart-ADAUSDT:5m'}[p]??p)+'"')
 .replace(/action="\/synthetic\/browser\/(settings|logout)"/g,(_,p)=>'action="#" data-demo-action="'+p+'"');
 const templates=Object.entries(views).map(([key,html])=>'<template id="demo-'+key+'">'+rewrite(html)+'</template>').join('');
 const js=String(function(){
 let capital='800',signedOut=false,previewed=false;
 const out=document.getElementById('demo-out'),note=document.getElementById('demo-note');
 function route(){let key=location.hash.slice(1)||'home';let anchor=null;
 if(['balance','positions','stats','rating'].includes(key)){anchor=key;key='home';}
 if(signedOut)key='logout';
 if(key==='logout'){out.innerHTML='<main><section><h2>Демонстрационный выход</h2><p>Серверной сессии нет.</p><button id="restart">Начать снова</button></section></main>';return;}
 if(key==='home'&&capital==='1000')key='home1000';
 if(key==='home1000'&&capital!=='1000')key='home';
 if(key==='settings'&&capital==='1000')key='confirmed';
 if(key==='preview'&&!previewed)key=capital==='1000'?'confirmed':'settings';
 if(key==='confirmed'&&capital!=='1000')key='settings';
 const template=document.getElementById('demo-'+key)||document.getElementById('demo-home');
 out.replaceChildren(template.content.cloneNode(true));note.textContent='';
 if(['settings','preview','confirmed'].includes(key)){const p=document.createElement('p');p.className='warn';p.textContent='Демо: доступен только пример 800 → 1000 USDT. Срок и расчёт зафиксированы для интерфейса; серверной проверки нет.';out.querySelector('main').prepend(p);}
 if(anchor)document.getElementById(anchor)?.scrollIntoView();else scrollTo(0,0);
 }
 function go(k){if(location.hash==='#'+k)route();else location.hash=k;}
 document.addEventListener('submit',e=>{e.preventDefault();const f=e.target;if(f.dataset.demoAction==='logout'){signedOut=true;previewed=false;go('logout');return;}
 if(f.dataset.demoAction!=='settings')return;const data=new FormData(f);
 if(data.get('action')==='preview'){if(capital==='1000'){note.textContent='Начните демо заново для повторного расчёта.';return;}if(data.get('value')!=='1000'){note.textContent='Введите 1000 — предусмотрен один фиксированный тестовый сценарий.';return;}previewed=true;go('preview');}
 else if(data.get('action')==='confirm'&&previewed&&data.get('value')==='b'.repeat(32)){capital='1000';previewed=false;go('confirmed');}
 });
 document.addEventListener('click',e=>{if(e.target.id==='restart'){capital='800';signedOut=false;previewed=false;go('home');}});
 addEventListener('hashchange',route);route();
 });
 return '<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'"><meta name="referrer" content="no-referrer"><title>DCA800 — автономное демо</title><style>'+css+'#demo-banner{padding:10px 12px;border-bottom:1px solid #64748b;background:#26374b;text-align:center}#demo-note{max-width:1080px;margin:auto;padding:0 12px;color:#f5ca82;overflow-wrap:anywhere}</style></head><body><div id="demo-banner"><strong>Автономное демо · тестовые данные</strong><p>Нет связи с биржей, Telegram, D1 или реальным счётом. Изменения не сохраняются после перезагрузки.</p></div><div id="demo-note" role="status"></div><div id="demo-out"></div><noscript>Для переключения разделов разрешите JavaScript в браузере.</noscript>'+templates+'<script>('+js+')();</script></body></html>';
}
const html=build();
writeFileSync(process.argv[2]??'demo/dca800-preview.html',html);
