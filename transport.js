"use strict";
(function(root){
const C=root.CreditLensCore, OFM="https://rebalancingflow.ofmcapital.com";
let base=null,last=null,cacheNote=null,active=false,lastAttempt=0;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
async function json(url,options={},timeout=18000){
 const ctrl=new AbortController(),t=setTimeout(()=>ctrl.abort(),timeout);
 try{let r=await fetch(url,{...options,signal:ctrl.signal,credentials:"omit"});
 if(!r.ok)throw Error("HTTP "+r.status+" from "+new URL(url,location.href).hostname);
 let d=await r.json();if(!d||typeof d!=="object")throw Error("Expected JSON response.");return d
 }finally{clearTimeout(t)}
}
async function remote(kind,args={}){
 let path,search=new URLSearchParams(args),proxy=new URLSearchParams({kind,...args});
 if(kind==="status")path="/api/desk/status";
 else if(kind==="activity")path="/api/desk/activity?"+search;
 else if(kind==="issue"){path="/api/desk/new-issues/"+encodeURIComponent(args.symbol)+"?peer_limit=5"}
 else throw Error("Unsupported OFM request");
 try{return {value:await json(OFM+path,{cache:"no-store"},25000),transport:"Direct OFM browser connection"}}
 catch(direct){throw Error("Direct OFM connection failed ("+direct.message+"). GitHub Pages is static; last complete publication remains available.")}
}
function db(){return new Promise((resolve,reject)=>{if(!root.indexedDB){reject(Error("Browser persistence unavailable."));return}const r=indexedDB.open("creditlens-v3",1);r.onupgradeneeded=()=>r.result.createObjectStore("feed");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}
async function readCache(){let connection=await db();try{return await new Promise((resolve,reject)=>{let r=connection.transaction("feed","readonly").objectStore("feed").get("complete");r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error)})}finally{connection.close()}}
async function writeCache(value){let connection=await db();try{await new Promise((resolve,reject)=>{let t=connection.transaction("feed","readwrite");t.objectStore("feed").put(value,"complete");t.oncomplete=resolve;t.onerror=()=>reject(t.error);t.onabort=()=>reject(t.error)})}finally{connection.close()}}
function stateFor(bundle,mode,retrieved,transport,error=null,lastCheck=null){
 let validated=C.validate(bundle),result=C.makeDesk(validated.payload,base,mode,validated.publication,retrieved);
 result.live={last_check:lastCheck,error,transport,has_complete_cache:true,persistence:cacheNote};
 return result;
}
async function init(){
 base=await json("./bootstrap.json",{cache:"no-store"});
 let cachedState=null;
 try{
 let saved=await readCache();
 if(saved&&saved.bundle){let v=C.validate(saved.bundle);
 if(v.payload.day>=base.day){last=saved;cachedState=stateFor(last.bundle,"cached",last.retrieved,last.transport,null,null)}}
 }catch(e){cacheNote="Local cache unavailable or rejected; retained bundled snapshot."}
 return {base,current:cachedState||{...base,live:{...base.live,persistence:cacheNote}}};
}
async function refresh(){
 if(active)throw Error("Refresh already running.");
 if(Date.now()-lastAttempt<30000)throw Error("A refresh was just attempted. Wait 30 seconds to respect provider fair use.");
 active=true;lastAttempt=Date.now();
 try{
 let first=await remote("status"),s=C.status(first.value),transport=first.transport,now=new Date().toISOString();
 if(last&&s.revision===last.bundle.status.revision&&s.latest_reported_day===last.bundle.status.latest_reported_day){
 last.bundle.status=s;
 try{await writeCache(last);cacheNote=null}catch{cacheNote="Persistent cache could not be updated."}
 return stateFor(last.bundle,"connected",last.retrieved,transport,null,now)
 }
 let pages=[],needed=null;
 for(let i=0;i<C.MAXP;i++){
 await wait(1100);
 let r=await remote("activity",{date:s.latest_reported_day,limit:String(C.PAGE),offset:String(i*C.PAGE)});
 let page=r.value;pages.push(page);transport=r.transport;
 if(i===0){let c=C.counts(page);needed=Math.max(1,Math.ceil(Math.max(...Object.values(c))/C.PAGE))}
 if(i+1===needed)break;
 }
 let bundle={status:s,pages};
 let validated=C.validate(bundle);
 if(validated.payload.day<base.day||last&&validated.payload.day<last.bundle.status.latest_reported_day)throw Error("Older publication cannot replace the last-good dataset.");
 // Wait before a tiny confirmation probe; reject the whole download if OFM was revised meanwhile.
 await wait(1100);
 bundle.confirmation=(await remote("status")).value;C.validate(bundle);
 let saved={bundle,retrieved:now,transport};last=saved;
 try{await writeCache(saved);cacheNote=null}catch{cacheNote="Publication loaded but persistent browser storage failed."}
 return stateFor(bundle,"connected",now,transport,null,new Date().toISOString())
 }finally{active=false}
}
function failure(current,error){
 return {...current,mode:current.mode==="connected"?"cached":current.mode,live:{...current.live,last_check:new Date().toISOString(),error:String(error?.message||error),persistence:cacheNote}};
}
function imported(p){let result=C.makeDesk(p,base,"imported",null);result.live={last_check:null,error:null,transport:"User JSON; source flags unauthenticated",has_complete_cache:!!last,persistence:"Imported data is not persisted as source-checked publication."};return result}
async function issue(symbol){if(!/^[A-Za-z0-9._-]{1,120}$/.test(symbol))throw Error("Enter an exact listed symbol or public issue ID.");return (await remote("issue",{symbol})).value}
async function sec(data){
 let cik=String(data.cik||"").trim();
 if(!/^\d{1,10}$/.test(cik))throw Error("Supply a valid SEC CIK.");
 throw Error("GitHub Pages is static. Download the SEC Companyfacts JSON, then use Analyze imported facts.");
}
root.CreditLensData={init,refresh,failure,imported,issue,sec,parseFacts:C.parseFacts};
})(globalThis);

