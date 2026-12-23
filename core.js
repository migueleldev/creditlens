"use strict";
(function(root){
const isNum=x=>typeof x==="number"&&Number.isFinite(x);
const iso=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x+"T00:00:00Z"))&&new Date(x+"T00:00:00Z").toISOString().slice(0,10)===x;
const num=x=>isNum(x)?x:null;
const exact=(a,b,abs=.01,rel=1e-8)=>isNum(a)&&isNum(b)&&Math.abs(a-b)<=Math.max(abs,rel*Math.max(Math.abs(a),Math.abs(b)));
const stable=x=>x===null||typeof x!=="object"?JSON.stringify(x):Array.isArray(x)?"["+x.map(stable).join(",")+"]":"{"+Object.keys(x).sort().map(k=>JSON.stringify(k)+":"+stable(x[k])).join(",")+"}";
const directions=["increase","decrease","review"], PAGE=500, MAXP=20;
const defaults={min_notional:500000,min_mark_pct:.5,min_funds:2,min_face:500000};
function status(s){if(!s||typeof s.revision!=="string"||!s.revision||!iso(s.latest_reported_day))throw Error("Invalid OFM status.");if(s.updating===true)throw Error("OFM is updating; retained last complete publication.");return s}
function counts(p){let c=Object.fromEntries(directions.map(d=>[d,p?.[d+"_count"]]));if(Object.values(c).some(n=>!Number.isInteger(n)||n<0||n>PAGE*MAXP))throw Error("Invalid publication counts.");return c}
function validate(bundle){
 const s=status(bundle?.status), pages=bundle?.pages;
 if(!Array.isArray(pages)||!pages.length||pages.length>MAXP)throw Error("No complete publication pages.");
 const c=counts(pages[0]),required=Math.max(1,Math.ceil(Math.max(...Object.values(c))/PAGE));
 if(pages.length!==required)throw Error("Publication pagination incomplete.");
 const merged={increase:[],decrease:[],review:[]}, seen=Object.fromEntries(directions.map(d=>[d,new Set()]));
 pages.forEach((p,i)=>{
 if(p?.revision!==s.revision||p?.day!==s.latest_reported_day)throw Error("Publication revision or date changed.");
 if(p.limit!=null&&p.limit!==PAGE||p.offset!=null&&p.offset!==i*PAGE)throw Error("Unexpected pagination metadata.");
 directions.forEach(d=>{
 if(p[d+"_count"]!==c[d])throw Error("Counts changed between pages.");
 let rows=p[d],expected=Math.max(0,Math.min(PAGE,c[d]-PAGE*i));
 if(!Array.isArray(rows)||rows.length!==expected||rows.some(r=>!r||typeof r!=="object"||Array.isArray(r)))throw Error("Incomplete "+d+" page "+(i+1)+".");
 const fingerprints=rows.map(stable);
 if(fingerprints.some(r=>seen[d].has(r)))throw Error("Repeated rows across pages.");
 fingerprints.forEach(r=>seen[d].add(r));merged[d].push(...rows);
 });
 });
 let conf=bundle.confirmation;if(conf&&(status(conf).revision!==s.revision||conf.latest_reported_day!==s.latest_reported_day))throw Error("Publication changed during retrieval.");
 const p={...pages[0],...merged}, funds={};
 (Array.isArray(p.coverage)?p.coverage:[]).forEach(f=>{if(typeof f?.etf==="string"&&f.snapshot&&typeof f.snapshot==="object")funds[f.etf]={date:f.snapshot.as_of_date,checked:f.snapshot.date_verification==="checked",on_selected_date:f.on_selected_date===true}});
 return {payload:p,publication:{complete_rows:true,pages:pages.length,raw_counts:c,rows_received:Object.values(c).reduce((a,b)=>a+b,0),review_count:c.review,funds,reporting_funds:Object.values(funds).filter(f=>f.on_selected_date).length,checked_funds:Object.values(funds).filter(f=>f.on_selected_date&&f.checked).length,fund_count:Object.keys(funds).length,publication_stale:s.publication_stale,degraded_count:s.degraded_count,built_at:s.built_at,latest_reported_day:s.latest_reported_day,last_full_universe_day:s.last_full_universe_day}};
}
function normalize(p){
 if(!p||!Array.isArray(p.increase)||!Array.isArray(p.decrease)||!iso(p.day))throw Error("Expected dated OFM activity with increase and decrease arrays.");
 const all=[...p.increase,...p.decrease],duplicate=new Map(),rows=[];
 for(let r of all){
 if(!r||typeof r!=="object"||!r.instrument_id||!iso(r.as_of_date)||!iso(r.previous_date)||r.previous_date>=r.as_of_date)continue;
 const key=JSON.stringify([r.instrument_id,r.etf_symbol,r.as_of_date,r.previous_date]);
 if(!duplicate.has(key))duplicate.set(key,[]);
 duplicate.get(key).push(r);
 }
 for(let list of duplicate.values()){
 const r=list[0],delta=num(r.quantity_delta),previous=num(r.previous_quantity),current=num(r.current_quantity),mark=r.currency==="USD"&&r.price_date===r.as_of_date?num(r.unit_price):null,notional=r.notional_currency==="USD"?num(r.estimated_notional):null,reasons=[];
 if(r.date_verification!=="checked")reasons.push("Holdings date not checked");
 if(r.identity_status!=="verified_identifier")reasons.push("Exact security identity needs review");
 if(r.quantity_basis!=="reported"||r.comparison_basis!=="reported")reasons.push("Quantity/comparison basis not reported");
 if(!["shares","face"].includes(r.quantity_unit))reasons.push("Incompatible or unknown unit");
 if([previous,current,delta].includes(null)||!exact(current-previous,delta))reasons.push("Quantity change cannot be reconciled");
 if(r.notional_currency!=="USD")reasons.push("Non-USD or unknown notional currency");
 if(delta!==null&&notional!==null&&delta*notional<0)reasons.push("Notional sign mismatch");
 if(list.some(x=>stable(x)!==stable(r)))reasons.push("Conflicting duplicate observations");
 if(typeof r.etf_symbol!=="string"||!r.etf_symbol.trim())reasons.push("ETF identity missing");
 if(r.as_of_date!==p.day)reasons.push("Row date differs from feed date");
 if(mark===null||mark<=0)reasons.push("Missing or non-positive unit mark");
 if(previous===null||current===null||previous<0||current<0)reasons.push("Missing or invalid reported quantity");
 if(typeof r.source_url!=="string"||!r.source_url.startsWith("https://"))reasons.push("Underlying source URL missing");
 let vs=r.value_evidence?.status;
 if(vs!=="verified")reasons.push("Provider valuation evidence not verified");
 if(r.interval_gap!==false)reasons.push("Consecutive reporting interval not confirmed");
 if([notional,mark,delta].includes(null)||!exact(notional,mark*delta,.05,1e-7))reasons.push("Estimated notional does not reconcile to mark x units");
 let old=num(r.previous_unit_price);
 // Provider may publish the prior mark inside a previous-observation object. Only accept matching date and USD.
 if(old===null&&r.previous?.price_date===r.previous_date&&r.previous?.currency==="USD")old=num(r.previous.unit_price);
 rows.push({id:String(r.instrument_id),ticker:String(r.display_ticker||r.instrument_id),issuer:String(r.name||"Unresolved issuer"),etf:r.etf_symbol,day:r.as_of_date,previous_day:r.previous_date,unit:r.quantity_unit,delta,previous,current,notional,position_pct:delta!==null&&previous>0?delta/previous*100:null,mark,price_date:r.price_date,source:r.source_url,source_label:r.source_label,value_status:vs||"not supplied",previous_mark:old,identity_status:r.identity_status,listing_status:r.listing_status,reasons,eligible:!reasons.length,quality:reasons.length?"Review needed":"Source-checked",raw:r});
 }
 rows.sort((a,b)=>Number(b.eligible)-Number(a.eligible)||Math.abs(b.notional||0)-Math.abs(a.notional||0));
 const map=new Map();
 for(const r of rows){let k=JSON.stringify([r.id,r.unit,r.day,r.previous_day]);if(!map.has(k))map.set(k,[]);map.get(k).push(r)}
 const groups=[];
 for(const items of map.values()){
 const f=items[0],eligible=items.every(r=>r.eligible),sum=k=>items.every(r=>isNum(r[k]))?items.reduce((t,r)=>t+r[k],0):null,common=k=>isNum(f[k])&&items.every(r=>r[k]===f[k])?f[k]:null,delta=sum("delta"),previous=sum("previous"),mark=common("mark"),oldmark=common("previous_mark");
 groups.push({id:f.id,ticker:f.ticker,issuer:f.issuer,unit:f.unit,day:f.day,previous_day:f.previous_day,etfs:items.map(r=>r.etf),delta,previous,current:sum("current"),position_pct:delta!==null&&previous>0?delta/previous*100:null,estimated_notional:sum("notional"),verified_notional:eligible?sum("notional"):null,mark,previous_mark:oldmark,mark_change:eligible&&mark!==null&&oldmark>0?(mark/oldmark-1)*100:null,eligible,rows:items});
 }
 groups.sort((a,b)=>Number(b.eligible)-Number(a.eligible)||Math.abs(b.estimated_notional||0)-Math.abs(a.estimated_notional||0));
 return {rows,groups};
}
function scan(groups,cfg=defaults){
 let candidates=[],rot=new Map();
 groups.forEach((g,i)=>{
 let rows=g.rows,valid=rows.filter(r=>r.eligible),vals=valid.map(r=>r.notional).filter(isNum),net=vals.reduce((a,b)=>a+b,0),gross=vals.reduce((a,b)=>a+Math.abs(b),0),funds=[...new Set(valid.map(r=>r.etf))].sort();
 if(g.eligible&&valid.length===rows.length&&funds.length>=cfg.min_funds&&gross>=cfg.min_notional){
 let rule="Multi-fund quantity consensus",priority=1,rationale="At least two funds report same-direction position changes.";
 if(vals.some(v=>v>0)&&vals.some(v=>v<0)){rule="Opposing fund changes";priority=2;rationale="Increases and reductions coexist in the same security and reporting interval."}
 else if(isNum(g.mark_change)&&Math.abs(g.mark_change)>=cfg.min_mark_pct&&net*g.mark_change<0){rule="Holdings / mark divergence";priority=3;rationale="Fund quantities moved in the opposite direction to the common reported holding mark."}
 candidates.push({rule,priority,groups:[i],ticker:g.ticker,issuer:g.issuer,funds,gross_notional:gross,net_notional:net,mark_change:g.mark_change,quantity:g.delta,unit:g.unit,evidence:"Source-checked OFM flags",rationale,day:g.day,blockers:["Verify security terms and issuer fundamentals","Executable two-sided quotes / depth","Borrow, distribution, financing and round-trip costs"],decision:"RESEARCH ONLY"});
 }
 const ignored=new Set(["Provider valuation evidence not verified","Estimated notional does not reconcile to mark x units","Missing or non-positive unit mark","Non-USD or unknown notional currency","Notional sign mismatch"]);
 let quantityGood=rows.every(r=>r.reasons.every(x=>ignored.has(x))&&isNum(r.delta)&&r.delta!==0&&r.raw.identity_status==="verified_identifier"&&r.raw.interval_gap===false);
 if(g.unit==="face"&&quantityGood&&new Set(rows.map(r=>r.etf)).size>=cfg.min_funds&&Math.abs(g.delta||0)>=cfg.min_face&&rows.every(r=>r.delta*g.delta>0)){
 let legs=rows.map(r=>[r.etf,Math.abs(r.delta)]).sort((a,b)=>String(a[0]).localeCompare(String(b[0]))),key=JSON.stringify([g.day,g.previous_day,legs]);if(!rot.has(key))rot.set(key,{pos:[],neg:[],legs});
 rot.get(key)[g.delta>0?"pos":"neg"].push({g,i});
 }
 });
 for(const {pos,neg,legs} of rot.values()){
 if(pos.length!==1||neg.length!==1||pos[0].g.id===neg[0].g.id)continue;
 let a=pos[0],b=neg[0];
 candidates.push({rule:"Matched face changes",priority:2,groups:[a.i,b.i],ticker:a.g.ticker+" / "+b.g.ticker,issuer:a.g.issuer+" / "+b.g.issuer,funds:legs.map(x=>x[0]),gross_notional:null,net_notional:null,mark_change:null,quantity:a.g.delta,unit:"face",evidence:"Quantity only; valuation not established",rationale:"Identical opposite face changes in the same funds and reporting interval; coincidence or portfolio mechanics are possible.",day:a.g.day,blockers:["Confirm distinct exact security terms and issuer credit","Call/reset, rank and rating comparability","Independent executable quotes and borrow"],decision:"RESEARCH ONLY"});
 }
 candidates.sort((a,b)=>b.priority-a.priority-(0)||((b.gross_notional||0)-(a.gross_notional||0))||Math.abs(b.quantity||0)-Math.abs(a.quantity||0)||a.ticker.localeCompare(b.ticker));
 return {settings:{...cfg},groups_evaluated:groups.length,candidates,note:"Ranked research queue; not a return or probability forecast."};
}
function makeDesk(p,base,mode,publication,retrieved=null){
 let n=normalize(p); let pub=publication||{complete_rows:false,funds:{},raw_counts:{increase:p.increase_count??null,decrease:p.decrease_count??null,review:p.review_count??null},rows_received:p.increase.length+p.decrease.length,reporting_funds:null,fund_count:null,review_count:null,pages:0};
 if(pub.complete_rows)pub.normalization_exclusions=pub.raw_counts.increase+pub.raw_counts.decrease-n.rows.length;
 return {...n,mode,day:p.day,revision:p.revision,retrieved,capture:mode==="captured"?base.capture:null,research:base.research,totals:{increase:p.increase_count??null,decrease:p.decrease_count??null,subset:n.rows.length},publication:pub,scan:scan(n.groups),source:"https://rebalancingflow.ofmcapital.com/api/desk/activity",note:"Holdings changes are not trades; marks are not executable quotes."};
}
const tags={ocf:["NetCashProvidedByUsedInOperatingActivities"],capex:["PaymentsToAcquirePropertyPlantAndEquipment"],preferred_paid:["PaymentsOfDividendsPreferredStock"],total_dividends:["PaymentsOfDividends"],revenue:["RevenueFromContractWithCustomerExcludingAssessedTax","Revenues","SalesRevenueNet"],net_income:["NetIncomeLoss","ProfitLoss"],cash:["CashAndCashEquivalentsAtCarryingValue"],short_investments:["ShortTermInvestments"],current_debt:["LongTermDebtCurrent"]};
function parseFacts(doc,cutoff){
 if(!iso(cutoff)||!doc?.facts?.["us-gaap"]||!/^\d{1,10}$/.test(String(doc.cik))||typeof doc.entityName!=="string")throw Error("Invalid SEC Companyfacts JSON or cutoff.");
 let gaap=doc.facts["us-gaap"],cik=String(doc.cik).padStart(10,"0");
 const eligible=names=>names.flatMap(tag=>(Array.isArray(gaap[tag]?.units?.USD)?gaap[tag].units.USD:[]).filter(f=>iso(f.filed)&&iso(f.end)&&f.end<=f.filed&&f.filed<cutoff&&["10-K","10-Q","10-K/A","10-Q/A"].includes(f.form)&&isNum(f.val)&&typeof f.accn==="string"&&/^\d{10}-\d{2}-\d{6}$/.test(f.accn)).map(f=>({tag,f})));
 const days=(a,b)=>(Date.parse(b)-Date.parse(a))/86400000;
 let anchors=eligible(tags.ocf).filter(({f})=>iso(f.start)&&days(f.start,f.end)>=70&&days(f.start,f.end)<=370).sort((a,b)=>b.f.end.localeCompare(a.f.end)||b.f.filed.localeCompare(a.f.filed)||days(b.f.start,b.f.end)-days(a.f.start,a.f.end));
 if(!anchors.length)throw Error("No eligible operating cash-flow period before the cutoff.");
 let a=anchors[0].f,metrics={},audit={};
 for(const [key,names] of Object.entries(tags)){
 const point=["cash","short_investments","current_debt"].includes(key);
 let matches=eligible(names).filter(({f})=>f.accn===a.accn&&f.end===a.end&&(point?!f.start:f.start===a.start));
 if(matches.length&&new Set(matches.map(x=>x.f.val)).size===1){let {tag,f}=matches[0];metrics[key]=f.val;audit[key]={tag,start:f.start??null,end:f.end,filed:f.filed,accession:f.accn,unit:"USD"}}else metrics[key]=null;
 }
 let m=metrics,fcf=m.ocf!==null&&m.capex!==null&&m.capex>=0?m.ocf-m.capex:null,coverage=m.ocf!==null&&m.preferred_paid>0?m.ocf/m.preferred_paid:null,liquid=m.cash!==null&&m.short_investments!==null?m.cash+m.short_investments:null;
 return {fundamentals:{issuer:doc.entityName,cik,period_start:a.start,period_end:a.end,filed:a.filed,form:a.form,accession:a.accn,source:"https://www.sec.gov/Archives/edgar/data/"+Number(cik)+"/"+a.accn.replaceAll("-","")+"/"+a.accn+"-index.htm",method:"Matched SEC XBRL filing, USD and period. Missing or conflicting values remain unavailable.",metrics,audit,notes:["Issuer-to-security mapping must be confirmed. Financial issuers may require other regulatory and liquidity metrics."]},coverage:{ocf_coverage:coverage,fcf_proxy:fcf,fcf_coverage:fcf!==null&&m.preferred_paid>0?fcf/m.preferred_paid:null,liquid_assets:liquid,current_debt_ratio:liquid!==null&&m.current_debt>0?liquid/m.current_debt:null,status:coverage===null?"Insufficient evidence":coverage<1?"Coverage shortfall":"Operating coverage ≥ 1x"}};
}
root.CreditLensCore={PAGE,MAXP,directions,defaults,status,counts,validate,normalize,scan,makeDesk,parseFacts};
})(typeof globalThis!=="undefined"?globalThis:this);

