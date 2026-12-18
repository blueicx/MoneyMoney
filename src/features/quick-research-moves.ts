import type {DataLakeCatalog} from '../storage/data-lake';
import type {MarketId} from './research-contracts';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import {marketWindow} from './desk-brief';

const day=86_400_000, cap=8, threshold=3;
type Catalog=Pick<DataLakeCatalog,'resolveInstrument'|'listSnapshots'|'readSnapshotBarsExact'>;
const kind={stocks:'stock',options:'option',crypto:'crypto',prediction:'prediction'} as const;
const time=(value:unknown)=>{
  if(value instanceof Date)return value.getTime();
  const raw=String(value??'');
  return parseEvidenceTimestamp(/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d:\d\d(?:\.\d{1,3})?$/.test(raw)?raw.replace(' ','T')+'Z':raw);
};
const iso=(value:number)=>new Date(value).toISOString();
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>0?value:null;

/** A short, fixed-evidence watchlist scan. It deliberately does not fetch quotes. */
export async function quickResearchMoves(market:MarketId,now:number,watchlist:()=>string[],catalog:Catalog,includeWindow=false){
  if(!Object.hasOwn(kind,market)||!Number.isFinite(now))throw Error('快速研究市场或时间无效');
  let ids:string[];
  try{
    const values=watchlist();
    if(!Array.isArray(values)||values.length>2000)throw Error();
    ids=[...new Set(values.filter(id=>typeof id==='string'&&id.startsWith(kind[market]+':')))];
  }catch{
    return {market,status:'unavailable' as const,reason:'保存的自选无法读取',count:null,covered:0,thresholdPct:threshold,rows:[]};
  }
  const rows=[];
  for(const instrument of ids.slice(0,cap)){
    const unknown={instrument,status:'unknown' as const,movePct:null,reference:null};
    try{
      if(!(['stocks','crypto'].includes(market))){
        rows.push({...unknown,reason:'这个市场还没有可比较的固定日线口径'});continue;
      }
      const ref=catalog.resolveInstrument(market,instrument);
      if(ref?.id!==instrument||catalog.resolveInstrument(market,ref.symbol)?.id!==instrument){
        rows.push({...unknown,reason:'标的或归档身份无法唯一对齐'});continue;
      }
      const saved=catalog.listSnapshots({market,instrument:ref.symbol,timeframe:'1d',asOfFrom:iso(now-7*day),limit:8})
        .find(row=>row.id.startsWith('snapshot_observed_')&&time(row.asOf)<=now);
      if(!saved){
        rows.push({...unknown,reason:'近期没有绑定到时点的日线快照'});continue;
      }
      const snapshot=await catalog.readSnapshotBarsExact(saved,{maxRows:6000,maxFileBytes:8*1024*1024});
      // A saved intraday observation of today's daily interval is not a
      // confirmed daily close. Require the full interval before the snapshot.
      const complete=snapshot.rows.filter(row=>time(row.timestamp)+day<=time(saved.asOf));
      const [a,b]=complete.slice(-2);
      const at=time(a?.timestamp),bt=time(b?.timestamp),aa=time(a?.availabilityObservedAt),ba=time(b?.availabilityObservedAt),asOf=time(saved.asOf);
      const previous=number(a?.close),latest=number(b?.close);
      const gap=market==='crypto'?bt-at===day:bt-at>=day&&bt-at<=4*day;
      const coherent=previous&&latest&&snapshot.dataStatus==='historical'&&snapshot.currency&&snapshot.source
        &&['unadjusted','split-adjusted','forward-adjusted'].includes(snapshot.adjustment)&&gap&&at<=aa&&bt<=ba&&aa<=asOf&&ba<=asOf&&asOf<=now;
      if(!coherent||complete.length>2&&time(complete.at(-3)?.timestamp)>=at){
        rows.push({...unknown,reason:'两笔价格、复权、币种或时点不能核验'});continue;
      }
      const reference={id:saved.id,contentHash:saved.contentHash,source:snapshot.source!,adjustment:snapshot.adjustment,currency:snapshot.currency!,
        asOf:saved.asOf,from:iso(at),to:iso(bt)};
      if(now-bt>4*day){
        rows.push({...unknown,status:'stale' as const,reference,reason:'最新保存价格已超过四天，不列为近期异动'});continue;
      }
      const pct=(latest/previous-1)*100;
      if(!Number.isFinite(pct)||Math.abs(pct)>100000){
        rows.push({...unknown,reason:'保存价格的变动幅度不可核验'});continue;
      }
      rows.push({instrument,status:Math.abs(pct)>=threshold?'move' as const:'quiet' as const,movePct:pct,reference,
        ...(includeWindow?{window:marketWindow(market,instrument,complete,reference,now)}:{}),
        reason:'最近两笔可核验的日线收盘价；不推断中间是否存在停牌或数据缺失'});
    }catch{rows.push({...unknown,reason:'保存的快照、文件或 Hash 暂不可核验'});}
  }
  const covered=rows.filter(row=>row.status==='move'||row.status==='quiet').length;
  return {market,count:ids.length,covered,thresholdPct:threshold,rows,status:!ids.length?'empty' as const:covered===ids.length?'available' as const:'partial' as const,
    reason:'最多核对前 8 个同市场自选。只展示保存样本支持的收盘价变动，缺证据不会当作无异动。'};
}
