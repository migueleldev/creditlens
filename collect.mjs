import fs from 'node:fs/promises';
import './core.js';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const exec=promisify(execFile);
const C=globalThis.CreditLensCore;
const OFM='https://rebalancingflow.ofmcapital.com', SEC='https://data.sec.gov', PREV='https://migueleldev.github.io/creditlens/automated.json';
const ua='CreditLens research (https://github.com/migueleldev/creditlens)';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const iso=()=>new Date().toISOString();
const pad=n=>String(Number(n)).padStart(10,'0');
const normalize=s=>String(s||'').toUpperCase().replace(/\bVARIABLE RATE\b|\bFIXED RATE\b|\bFLOATING RATE\b/g,'').replace(/[^A-Z0-9]/g,'');
const aliases=new Map([
 ['METAPLATFORMS','1326801'],['METAPLATFORMSINC','1326801'],
 ['STRATEGY','1050446'],['STRATEGYINC','1050446'],['MICROSTRATEGYINC','1050446'],
 ['USBANCORP','36104'],['USBANCORPDE','36104'],
 ['BANKOFAMERICA','70858'],['BANKOFAMERICACORP','70858'],['BANKOFAMERICACORPORATION','70858'],
 ['VERIZONCOMMUNICATIONS','732712'],['VERIZONCOMMUNICATIONSINC','732712']
]);
async function get(url, sec=false){
  const res=await fetch(url,{headers:{'User-Agent':ua,Accept:'application/json'},signal:AbortSignal.timeout(30000)});
  if(!res.ok)throw Error('HTTP '+res.status+' from '+new URL(url).hostname);
  const x=await res.json(); if(!x||typeof x!=='object')throw Error('Invalid JSON');
  return x;
}
function compactError(e){return String(e.message||e).slice(0,200)}
async function ofm(prior){
  const s=C.status(await get(OFM+'/api/desk/status'));let pages=[],need;
  if(prior?.revision===s.revision&&prior.day===s.latest_reported_day){const groups=prior.candidates.flatMap(c=>c.groups.map(g=>({...g,rows:[]})));return {groups,meta:{...prior,checked_at:iso(),stale:s.publication_stale}}}
  for(let i=0;i<C.MAXP;i++){
    await sleep(1100);
    const p=await get(OFM+'/api/desk/activity?'+new URLSearchParams({date:s.latest_reported_day,limit:C.PAGE,offset:i*C.PAGE}));
    pages.push(p); if(i===0)need=Math.max(1,Math.ceil(Math.max(...Object.values(C.counts(p)))/C.PAGE));if(i+1===need)break;
  }
  await sleep(1100);
  const v=C.validate({status:s,pages,confirmation:await get(OFM+'/api/desk/status')});
  const n=C.normalize(v.payload), q=C.scan(n.groups);
  // Only derived signals and coverage are published, not the ETF source files.
  return {groups:n.groups,meta:{day:v.payload.day,revision:s.revision,rows:n.rows.length,groups:n.groups.length,count:q.candidates.length,funds:v.publication.reporting_funds,fund_count:v.publication.fund_count,stale:s.publication_stale,checked_at:iso(),candidates:q.candidates.map(c=>({...c,groups:c.groups.map(i=>({id:n.groups[i].id,ticker:n.groups[i].ticker,issuer:n.groups[i].issuer}))}))}};
}
function groupsToMap(groups, directory){
  const byName=new Map();
  for(const a of Object.values(directory||{})){
    let n=normalize(a.title);if(!n||!a.cik_str)continue;
    if(!byName.has(n))byName.set(n,new Set());byName.get(n).add(String(a.cik_str));
  }
  const out={};
  for(const g of groups){
    let n=normalize(g.issuer),listed=byName.get(n),cik=aliases.get(n);
    let supplied=[...new Set((g.rows||[]).map(r=>String(r.raw?.issuer_cik||'')).filter(x=>/^\d{1,10}$/.test(x)))];
    if(!cik&&supplied.length===1&&g.rows.every(r=>r.identity_status==='verified_identifier'))cik=supplied[0];
    if(!cik&&listed?.size===1)cik=[...listed][0];
    if(cik)out[g.id]={cik:pad(cik),issuer:g.issuer,ticker:g.ticker};
  }return out;
}
async function run(){
 const started=iso(),base=JSON.parse(await fs.readFile('bootstrap.json','utf8'));
 let prior={};try{let p=await get(PREV+'?v='+Date.now());if(p.schema===1)prior=p}catch{}
 let result={schema:1,checked_at:started,ofm:null,ofm_error:null,filings:{},mapping:{},terms:{},market:{},errors:[],sec_source:'SEC EDGAR Companyfacts',ofm_source:OFM+'/api/desk/activity'};
 let groups=base.groups,priorityIds=base.scan.candidates.flatMap(c=>c.groups.map(i=>base.groups[i].id));
 try{let x=await ofm(prior.ofm);groups=x.groups;result.ofm=x.meta;priorityIds=x.meta.candidates.flatMap(c=>c.groups.map(g=>g.id));console.log('OFM VALIDATED',x.meta.day,x.meta.rows,x.meta.count)}
 catch(e){result.ofm=prior.ofm||null;result.ofm_error=compactError(e);console.log('OFM unavailable',result.ofm_error)}
 let directory={},secDenied=Date.now()-Date.parse(prior.sec_denied_at||'')<12*3600*1000;result.sec_denied_at=prior.sec_denied_at||null;
 if(!secDenied){try{directory=await get('https://www.sec.gov/files/company_tickers.json',true)}catch(e){result.errors.push('SEC issuer directory: '+compactError(e));if(/HTTP 403|HTTP 429/.test(e.message)){secDenied=true;result.sec_denied_at=iso()}}}else result.errors.push('SEC direct access declined; retry deferred for 12 hours. Using primary issuer report sources where available.');
 result.mapping={...(prior.mapping||{}),...groupsToMap(groups,directory)};
 // Retain known candidate mappings and fetch the current scan first; 12 unique issuers per run.
 const selected=[];for(const id of [...priorityIds,...base.groups.filter(g=>g.ticker!=='VZ 6.75% 2057').map(g=>g.id)]){
    let m=result.mapping[id]||groupsToMap(base.groups,directory)[id];
    if(m){result.mapping[id]=m;if(!selected.some(s=>s.cik===m.cik)&&selected.length<12)selected.push(m)}
 }
 const tomorrow=new Date(Date.now()+86400000).toISOString().slice(0,10);
 for(const m of selected){
   await sleep(1200);
   try{
     if(secDenied)throw Error('SEC access temporarily unavailable');
     let doc=await get(SEC+'/api/xbrl/companyfacts/CIK'+m.cik+'.json',true);
     if(pad(doc.cik)!==m.cik)throw Error('SEC CIK mismatch');
     let analysis=C.parseFacts(doc,tomorrow);
     result.filings[m.cik]={...analysis,checked_at:iso(),state:'current'};
     console.log('SEC VALIDATED',m.cik,analysis.fundamentals.issuer,analysis.fundamentals.filed);
   }catch(e){
     let old=prior.filings?.[m.cik];
     if(/HTTP 403|HTTP 429/.test(String(e?.message))){secDenied=true;result.sec_denied_at=iso()}
     // Re-check the issuer's published reports periodically, rather than repeatedly downloading a known PDF.
     if(old?.origin==='Issuer investor relations'&&old.parse_version===2&&old.state==='current'&&Date.now()-Date.parse(old.checked_at)<6*3600*1000){result.filings[m.cik]=old;continue}
     try{
       const p=await exec('python3',['issuer_fallback.py',m.cik],{timeout:100000,maxBuffer:500000});
       let x=JSON.parse(p.stdout);
       if(!x.fundamentals||x.fundamentals.cik!==m.cik)throw Error('Issuer report validation failed');
       if(old?.fundamentals?.period_end>x.fundamentals.period_end){result.filings[m.cik]={...old,state:'retained',error:'New source was older'}}else result.filings[m.cik]=x;
       console.log('ISSUER REPORT VALIDATED',m.cik,x.fundamentals.period_end,x.fundamentals.metrics.ocf,x.fundamentals.metrics.preferred_paid)
     }catch(f){
       let detail=compactError(e)+'; '+String(f.stdout||f.message).slice(0,200);
       result.filings[m.cik]=old?.fundamentals?{...old,state:'retained',error:detail}:{state:'unavailable',error:detail};
       console.log('FILING unavailable',m.cik,detail)
     }
   }
 }
 // Automatically fetch accessible issue analytics for shortlisted securities.
 for(const id of [...new Set(priorityIds)].slice(0,12)){
   let g=groups.find(g=>g.id===id);if(!g)continue;
   try{await sleep(1100);let r=await get(OFM+'/api/desk/new-issues/'+encodeURIComponent(g.ticker)+'?peer_limit=5');
    let t=r.issue,a=t?.analytics;if(!t||!a)throw Error('No matching issue');
    result.terms[id]={date:r.desk_date||null,checked_at:iso(),issuer:t.issuer_name||g.issuer,yield:a.current_yield_pct??null,ytw:a.ytw_pct??null,oas:a.oas_bps??null,duration:a.oad_effective_duration??null,state:'current',source:OFM+'/api/desk/new-issues/'+encodeURIComponent(g.ticker)+'?peer_limit=5'};
   }catch(e){let old=prior.terms?.[id];result.terms[id]=old?{...old,state:'retained',error:compactError(e)}:{state:'unavailable',error:compactError(e)}}
 }
 // Dated OFM database market context: not a streaming quote.
 for(const id of [...new Set(priorityIds)].slice(0,8)){
   let g=groups.find(g=>g.id===id);if(!g||!result.ofm?.day)continue;
   let old=prior.market?.[id];
   if(old?.state==='current'&&Date.now()-Date.parse(old.checked_at)<3600000){result.market[id]=old;continue}
   try{
     await sleep(1100);
     let end=result.ofm.day,start=new Date(Date.parse(end)-7*86400000).toISOString().slice(0,10);
     let source=OFM+'/api/desk/history/'+encodeURIComponent(id)+'?'+new URLSearchParams({start,end});
     let r=await get(source),rows=(r.market?.rows||[]).filter(x=>x.status==='ok'&&Number.isFinite(x.price_change_percent)&&/^\d{4}-\d{2}-\d{2}$/.test(x.volume_date||'')).sort((a,b)=>b.volume_date.localeCompare(a.volume_date));
     if(!rows.length)throw Error('No dated OFM market bar context');
     let x=rows[0];result.market[id]={state:'current',date:x.volume_date,change:x.price_change_percent,symbol:x.market_symbol||null,source,checked_at:iso(),provider_checked_at:r.market?.cache?.freshness?.last_successful_at||null,verified:r.market?.source_profile?.verified===true};
   }catch(e){if(old)result.market[id]={...old,state:'retained',error:compactError(e)}}
 }
 result.completed_at=iso();
 await fs.writeFile('automated.json',JSON.stringify(result));
 console.log('PUBLISH',Object.values(result.filings).filter(x=>x.state==='current').length,'fresh SEC issuer analyses;',Object.values(result.terms).filter(x=>x.state==='current').length,'issue analytics');
}
if(process.argv[1]?.endsWith('collect.mjs'))await run();
export {groupsToMap,normalize};

