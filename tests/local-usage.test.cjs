const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const window={};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../src/web/public/local-usage.js'),'utf8'),{window});
const {createLocalUsage,storageKey}=window.MoneyLocalUsage;
const fixture=()=>{
 let privateSession=true;const map=new Map(), jobs=[];
 const storage={getItem:key=>map.get(key)||null,setItem:(key,value)=>map.set(key,value)};
 const make=()=>createLocalUsage(storage,()=>privateSession,job=>jobs.push(job));
 const drain=()=>{while(jobs.length)jobs.shift()();};
 return {map,make,drain,guest:()=>{privateSession=false;}};
};

test('default off and guest sessions do not create or return usage data',()=>{
 const {map,make,drain,guest}=fixture(), usage=make();
 assert.equal(usage.snapshot().enabled,false);
 usage.record('opens','research-lab');usage.record('loads','research',24);usage.record('errors','client');
 drain();assert.equal(map.size,0);
 assert.equal(usage.setEnabled(true),true);
 usage.record('opens','research-lab');drain();assert.equal(usage.snapshot().opens['research-lab'].count,1);
 guest();
 assert.equal(usage.snapshot(),null);
 assert.equal(usage.setEnabled(true),false);
 const same=map.get(storageKey);usage.record('errors','client');drain();assert.equal(map.get(storageKey),same);
});

test('only allowlisted aggregates survive; clear and disable drop pre-existing in-flight samples across tabs',()=>{
 const {map,make,drain}=fixture(), first=make(), second=make();
 first.setEnabled(true);second.sync();
 first.record('opens','events');first.record('opens','stock:us:AAPL');
 first.record('loads','events',18.4);first.record('loads','events',21.9);
 first.record('loads','events',-1); first.record('loads','events',Infinity);
 drain();const oldConsent=first.token();first.setEnabled(false);first.setEnabled(true);second.sync();
 first.record('loads','events',99,oldConsent);
 first.record('errors','private raw exception'); first.record('errors','client');
 drain();
 const data=first.snapshot();assert.equal(data.opens.events.count,1);
 assert.equal(data.loads.events.count,2);assert.equal(data.loads.events.totalMs,40);
 assert.equal(data.errors.client.count,1);
 assert.doesNotMatch(map.get(storageKey),/AAPL|exception/);
 second.record('opens','events');first.setEnabled(false);first.setEnabled(true);
 drain();assert.equal(first.snapshot().opens.events.count,1);
 first.record('opens','events');second.clear();drain();
 assert.equal(Object.keys(first.snapshot().opens).length,0);
 assert.equal(first.snapshot().enabled,true);
});

test('storage denial keeps the option off without affecting the dashboard',()=>{
 const usage=createLocalUsage({getItem(){throw Error();},setItem(){throw Error();}},()=>true);
 assert.equal(usage.snapshot().available,false);
 assert.equal(usage.setEnabled(true),false);
 assert.doesNotThrow(()=>usage.record('errors','client'));
});
