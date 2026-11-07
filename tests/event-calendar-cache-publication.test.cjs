const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const macro=require('../dist/features/external-market-data'),earnings=require('../dist/features/earnings-calendar'),translation=require('../dist/features/market-translation');
const original={macro:macro.getMacroCalendar,earnings:earnings.getEarningsCalendar,translation:translation.translateEnglishTitles,write:fs.promises.writeFile,rename:fs.promises.rename,unlink:fs.promises.unlink};
const cache=path.join(process.env.MONEYMONEY_DATA_DIR,'upcoming-events.cache.json');
macro.getMacroCalendar=async()=>({source:'isolated fixture',fetchedAt:new Date().toISOString(),events:[],stale:false});
earnings.getEarningsCalendar=async date=>({date,items:[],source:'isolated fixture',fetchedAt:new Date().toISOString(),count:0});
translation.translateEnglishTitles=async()=>new Map();
const {getUpcomingEventCalendar}=require('../dist/features/event-calendar');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const pending=new Set();
const track=fn=>function(...args){const action=fn.apply(this,args);pending.add(action);action.then(()=>pending.delete(action),()=>pending.delete(action));return action;};
const trackedWrite=track(original.write),trackedRename=track(original.rename);
fs.promises.writeFile=trackedWrite;fs.promises.rename=trackedRename;fs.promises.unlink=track(original.unlink);
async function drain(){for(let i=0;i<50;i++){await tick();if(!pending.size){await tick();if(!pending.size)return;}await Promise.allSettled([...pending]);}throw Error('isolated cache publications did not drain');}

test('readers retain complete disk JSON while a replacement is being written',async()=>{
 await getUpcomingEventCalendar(2,true);await drain();
 let release,started;const gate=new Promise(r=>release=r),writing=new Promise(r=>started=r);let intercepted=false;
 fs.promises.writeFile=function(file,body,...args){
  const action=(async()=>{if(!intercepted&&path.basename(String(file)).startsWith('upcoming-events.cache.json')){intercepted=true;await original.write.call(this,file,'{',...args);started();await gate;}return original.write.call(this,file,body,...args);})();
  pending.add(action);action.then(()=>pending.delete(action),()=>pending.delete(action));return action;
 };
 const refresh=getUpcomingEventCalendar(3,true);
 try{await writing;const saved=JSON.parse(await fs.promises.readFile(cache,'utf8'));assert.ok(Array.isArray(saved.events));assert.equal((Date.parse(saved.endDate)-Date.parse(saved.startDate))/86400000,2);}
 finally{release();await refresh;await drain();fs.promises.writeFile=trackedWrite;}
});

test('a delayed translation cannot replace a newer calendar horizon',async()=>{
 let release,started;const gate=new Promise(r=>release=r),translating=new Promise(r=>started=r);
 macro.getMacroCalendar=async()=>({source:'isolated fixture',fetchedAt:new Date().toISOString(),events:[{title:'Isolated newly named release',date:new Date().toISOString(),impact:'low',country:'USD',impactLabel:'low'}],stale:false});
 translation.translateEnglishTitles=async()=>{started();await gate;return new Map();};
 fs.promises.writeFile=function(...args){const action=original.write.apply(this,args);pending.add(action);action.then(()=>pending.delete(action),()=>pending.delete(action));return action;};
 try{await getUpcomingEventCalendar(4,true);await translating;const latest=await getUpcomingEventCalendar(5,true);release();await drain();const saved=JSON.parse(await fs.promises.readFile(cache,'utf8'));assert.equal(saved.endDate,latest.endDate,'late translation must not restore the four-day snapshot');}
 finally{release();await drain();fs.promises.writeFile=trackedWrite;translation.translateEnglishTitles=original.translation;}
});

test('publication failure preserves the prior cache, removes temporary files and does not poison later writes',async()=>{
 macro.getMacroCalendar=async()=>({source:'isolated fixture',fetchedAt:new Date().toISOString(),events:[],stale:false});translation.translateEnglishTitles=async()=>new Map();
 await getUpcomingEventCalendar(6,true);await drain();const before=await fs.promises.readFile(cache,'utf8');
 fs.promises.rename=async()=>{throw Error('isolated publish failure');};
 try{await getUpcomingEventCalendar(7,true);await drain();assert.equal(await fs.promises.readFile(cache,'utf8'),before);assert.equal((await fs.promises.readdir(path.dirname(cache))).filter(n=>n.endsWith('.tmp')).length,0);}
 finally{fs.promises.rename=trackedRename;}
 const latest=await getUpcomingEventCalendar(8,true);await drain();assert.equal(JSON.parse(await fs.promises.readFile(cache,'utf8')).endDate,latest.endDate);
});
test.after(async()=>{await drain();macro.getMacroCalendar=original.macro;earnings.getEarningsCalendar=original.earnings;translation.translateEnglishTitles=original.translation;fs.promises.writeFile=original.write;fs.promises.rename=original.rename;fs.promises.unlink=original.unlink;});
