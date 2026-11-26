import {createHash} from 'node:crypto';
import type {DataLakeCatalog} from '../storage/data-lake';
import {createEvidenceRef,type EvidenceRef} from './evidence-contract';
import {methodologyRef} from './methodology-catalog';

type Catalog=Pick<DataLakeCatalog,'getSnapshot'|'resolveInstrument'|'readSnapshotBarsExact'>;
type Ref={id:string;contentHash:string;instrument:string};
type Series={ref:Ref;reason:string|null;currency:string|null;adjustment:string|null;session:string|null;
 evidence:EvidenceRef|null;returns:Map<number,number>};
const day=86_400_000;
const readBudget={maxRows:6000,maxFileBytes:16*1024*1024};
const hash=/^[a-f0-9]{64}$/;
const identity=/^(?:stock:(?:us|nasdaq|nyse):[A-Z0-9.-]{1,20}|crypto:binance:[A-Z0-9]{1,30})$/;
const timestamp=(value:unknown)=>value instanceof Date?value.getTime():
 typeof value==='string'&&/(?:Z|[+-]\d\d:\d\d)$/i.test(value)?Date.parse(value):NaN;
// Parquet TIMESTAMP_MS is stored in UTC. Node bindings may return a Date or
// a timestamp object whose string form omits the timezone.
function storedTimestamp(value:unknown){
 const text=String(value??''), match=/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(text);
 return timestamp(match?text.replace(' ','T')+'Z':typeof value==='object'&&!(value instanceof Date)?text:value);
}
const iso=(value:number)=>new Date(value).toISOString();
const finite=(value:number)=>Number.isFinite(value);
function keys(value:unknown,allowed:string[]):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>allowed.includes(key));
}
function int(value:unknown,low:number,high:number){
 if(typeof value!=='number'||!Number.isInteger(value)||value<low||value>high)throw Error('滚动窗口、间隔或最少样本超出范围');
 return value;
}

async function readSeries(catalog:Catalog,ref:Ref,cutoff:number):Promise<Series>{
 const unavailable=(reason:string):Series=>({ref,reason,returns:new Map(),currency:null,adjustment:null,session:null,evidence:null});
 const market=ref.instrument.startsWith('stock:')?'stocks':'crypto';
 try {
  const snap=catalog.getSnapshot(ref.id), instrument=catalog.resolveInstrument(market,ref.instrument);
  if(!snap||snap.contentHash!==ref.contentHash||snap.dataset!=='bars'||snap.timeframe!=='1d'||snap.market!==market||
   instrument?.id!==ref.instrument||snap.instrument!==instrument.symbol)return unavailable('保存快照的标的、周期或 Hash 不匹配。');
  const asOf=timestamp(snap.asOf);
  if(!finite(asOf)||asOf>cutoff)return unavailable('快照晚于计算截止时间或缺少时点证明。');
  const result=await catalog.readSnapshotBarsExact(snap,readBudget);
  if(result.dataStatus!=='historical'||result.snapshot.contentHash!==ref.contentHash||result.snapshot.id!==ref.id||
   !result.source||market==='crypto'&&result.source.split(',').some(part=>!/^binance(?:$|[\s:_-])/i.test(part.trim()))||
   !result.currency||!/^[A-Z]{3,8}$/.test(result.currency)||
   !(market==='stocks'?['adjusted','split-adjusted','total-return-adjusted']:['adjusted','unadjusted']).includes(result.adjustment)){
   return unavailable('行情来源、文件、币种、时段或复权口径不可核验。');
  }
  const published=timestamp(result.publishedAt),fetched=timestamp(result.serverFetchedAt);
  if(!finite(published)||!finite(fetched)||published>fetched||fetched>asOf)return unavailable('发布时间或抓取时间超出保存时点。');
  const returns=new Map<number,number>();let previous:number|null=null,priorClose:number|null=null;
  for(const row of result.rows){
   const at=storedTimestamp(row.timestamp),publishedAt=storedTimestamp(row.published_at),available=timestamp(row.availabilityObservedAt);
   const close=Number(row.close);
   if(!finite(at)||at>asOf||!finite(publishedAt)||publishedAt<at||!finite(available)||available<publishedAt||available>asOf||
    row.close==null||!finite(close)||close<=0||previous!==null&&at<=previous)return unavailable('逐行观察时间、价格或顺序不可核验。');
   if(previous!==null&&priorClose!==null&&at-previous===day){
    const change=close/priorClose-1;if(!finite(change))return unavailable('收益超出数值范围。');
    returns.set(at,change);
   }
   previous=at;priorClose=close;
  }
  const evidence=createEvidenceRef({market,instrument:ref.instrument,kind:'observed-daily-snapshot',source:result.source,
   publishedAt:iso(published),fetchedAt:iso(fetched),contentHash:ref.contentHash,coverage:'partial',
   unknownReason:'仅覆盖可核验的保存区间，不代表完整市场历史。'});
  return {ref,reason:null,currency:result.currency,session:result.session,adjustment:result.adjustment,evidence,returns};
 }catch{return unavailable('保存快照、分区文件或行级证据当前不可核验。');}
}

function pearson(pairs:[number,number][]){
 const scales=[Math.max(...pairs.map(([a])=>Math.abs(a))),Math.max(...pairs.map(([,b])=>Math.abs(b)))];
 if(scales.includes(0))return null;
 const scaled=pairs.map(([a,b])=>[a/scales[0],b/scales[1]]);
 const [meanA,meanB]=scaled.reduce(([a,b],[x,y])=>[a+x/scaled.length,b+y/scaled.length],[0,0]);
 const [cov,varA,varB]=scaled.reduce(([c,a,b],[x,y])=>[c+(x-meanA)*(y-meanB),a+(x-meanA)**2,b+(y-meanB)**2],[0,0,0]);
 if(varA<=0||varB<=0)return null;
 const value=cov/(Math.sqrt(varA)*Math.sqrt(varB));
 return finite(value)?Number(Math.max(-1,Math.min(1,value)).toFixed(4)):null;
}

export async function buildSavedCorrelation(input:unknown,catalog:Catalog,now=Date.now()){
 if(!keys(input,['refs','asOf','windowDays','stepDays','windows','minSamples']))throw Error('相关性请求包含未支持字段');
 if(!Array.isArray(input.refs)||input.refs.length<2||input.refs.length>8)throw Error('需选择 2–8 份保存快照');
 const refs:Ref[]=input.refs.map(value=>{
  if(!keys(value,['id','contentHash','instrument'])||typeof value.id!=='string'||!/^snapshot_observed_[a-zA-Z0-9_-]{1,128}$/.test(value.id)||
   typeof value.contentHash!=='string'||!hash.test(value.contentHash)||typeof value.instrument!=='string'||!identity.test(value.instrument)){
   throw Error('仅接受明确固定的美股或 Binance 现货观察快照');
  }
  return {id:value.id,contentHash:value.contentHash,instrument:value.instrument};
 });
 if(new Set(refs.map(ref=>ref.instrument)).size!==refs.length||new Set(refs.map(ref=>ref.id)).size!==refs.length)throw Error('标的与快照必须唯一');
 const asOf=timestamp(input.asOf), windowDays=int(input.windowDays,3,730), stepDays=int(input.stepDays,1,365),
  windows=int(input.windows,1,12),minSamples=int(input.minSamples,3,windowDays);
 if(!finite(asOf)||asOf>now||asOf-(windowDays+stepDays*(windows-1))*day<0)throw Error('截止时间无效或在未来');
 const series:Series[]=[];
 for(const ref of refs)series.push(await readSeries(catalog,ref,asOf));
 const result=Array.from({length:windows},(_,index)=>{
  const end=asOf-index*stepDays*day,start=end-windowDays*day;
  const pairs=series.flatMap((left,i)=>series.slice(i+1).map(right=>{
   const result={left:left.ref.instrument,right:right.ref.instrument,overlap:0,value:null as number|null,reason:null as string|null};
   if(left.reason||right.reason)return {...result,reason:'至少一份固定快照不可核验。'};
   if(left.currency!==right.currency)return {...result,reason:'币种不同，不做换算。'};
   if(left.adjustment!==right.adjustment)return {...result,reason:'复权口径不同。'};
   if(left.session&&right.session&&left.session!==right.session)return {...result,reason:'已知交易时段口径不同。'};
   const matches:[number,number][]=[];
   for(const [at,change] of left.returns){
    const other=right.returns.get(at);
    if(at-day>=start&&at<=end&&other!==undefined)matches.push([change,other]);
   }
   result.overlap=matches.length;
   if(matches.length<minSamples)return {...result,reason:'共同日收益低于最少样本门槛。'};
   const value=pearson(matches);
   return {...result,value,reason:value===null?'序列方差为零或计算超出范围。':null};
  }));
  return {start:iso(start),end:iso(end),pairs};
 });
 const all=result.flatMap(row=>row.pairs),usable=all.filter(pair=>pair.value!==null).length;
 const body={schemaVersion:1,asOf:iso(asOf),windowDays,stepDays,minSamples,
  dataStatus:usable===0?'unavailable':usable===all.length?'ready':'partial',
  reason:'所有窗口使用同一冻结快照，只匹配完全相同的 24 小时 UTC 收益区间。不跨缺口、不推算币种；空白时段口径保持未知。窗口是事后切分，不证明该窗口当时已归档。',
  methodologyRef:methodologyRef('correlation-matrix'),sources:series.map(({returns,...source})=>source),windows:result};
 return {...body,contentHash:createHash('sha256').update(JSON.stringify(body)).digest('hex')};
}

export function renderSavedCorrelationCsv(result:Awaited<ReturnType<typeof buildSavedCorrelation>>){
 const row=(fields:unknown[])=>fields.map(value=>'"'+String(value??'').replace(/"/g,'""')+'"').join(',');
 return '\uFEFF'+[row(['window_start','window_end','left','right','correlation','overlap','reason','report_hash']),
  ...result.windows.flatMap(window=>window.pairs.map(pair=>row([window.start,window.end,pair.left,pair.right,pair.value,pair.overlap,pair.reason,result.contentHash])))].join('\r\n');
}
