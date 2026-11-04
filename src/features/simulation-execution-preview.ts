import {createHash} from 'node:crypto';
import type {DataLakeCatalog} from '../storage/data-lake';
import {simulateOrder} from './simulation-order-lifecycle';

type Order=Parameters<typeof simulateOrder>[0];
type Input=Omit<Order,'frames'>&{snapshotId:string;market:'stocks'|'crypto';instrument:string;currency:string};
type Catalog=Pick<DataLakeCatalog,'getSnapshot'|'resolveInstrument'|'readSnapshotBarsExact'>;
const intervals:Record<string,number>={'1m':60000,'5m':300000,'15m':900000,'1h':3600000,'4h':14400000,'1d':86400000};
const stable=(x:any):string=>Array.isArray(x)?`[${x.map(stable).join(',')}]`:x&&typeof x==='object'?`{${Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>`${JSON.stringify(key)}:${stable(value)}`).join(',')}}`:JSON.stringify(x);
const digest=(value:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(value)))).digest('hex');

/** Replays only saved bars that have timing evidence before their close. */
export async function previewSimulationExecution(input:Input,deps:{catalog:Catalog;now?:()=>number}){
 const keys=['snapshotId','market','instrument','currency','side','orderType','quantity','limitPrice','submittedAt','latencyMs','expiresAt','evaluateUntil','cancelRequestedAt','cancelLatencyMs','feeBps','participationPct','initialCash','initialPosition'];
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.includes(key))||typeof input.snapshotId!=='string'||!input.snapshotId||input.snapshotId.length>240||!['stocks','crypto'].includes(input.market)||typeof input.instrument!=='string'||typeof input.currency!=='string'||!Number.isSafeInteger(input.evaluateUntil)||input.evaluateUntil>(deps.now||Date.now)())throw Error('快照、市场、标的或评估时间无效');
 const identity=deps.catalog.resolveInstrument(input.market,input.instrument),snapshot=deps.catalog.getSnapshot(input.snapshotId);
 if(!identity||identity.id!==input.instrument||!snapshot||snapshot.id!==input.snapshotId||snapshot.market!==input.market||snapshot.instrument!==identity.symbol||snapshot.dataset!=='bars'||!/^[a-f0-9]{64}$/.test(snapshot.contentHash)||!intervals[snapshot.timeframe])throw Error('已保存快照与规范标的、市场或周期不一致');
 const history=await deps.catalog.readSnapshotBarsExact(snapshot),duration=intervals[snapshot.timeframe],snapshotAsOf=Date.parse(snapshot.asOf),fetched=Date.parse(history.serverFetchedAt||'');
 if(history.dataStatus!=='historical'||history.snapshot.id!==snapshot.id||history.snapshot.contentHash!==snapshot.contentHash||history.currency!==input.currency||!history.source||!Number.isFinite(snapshotAsOf)||snapshotAsOf>(deps.now||Date.now)()||!Number.isFinite(fetched)||!Array.isArray(history.rows))throw Error('已保存快照、币种或时间证据不可核验');
 if(input.market==='crypto'&&(identity.venue!=='binance'||history.source.split(',').some(source=>!/^binance(?:$|[\s:_-])/i.test(source.trim()))))throw Error('现货快照来源不能核验所选交易所');
 const acceptedAt=input.submittedAt+input.latencyMs,cancelAt=input.cancelRequestedAt===null?Infinity:input.cancelRequestedAt+input.cancelLatencyMs,frames:Array<{time:number;price:number;volume:number}>=[];let unavailable=0,excluded=0;
 for(const row of history.rows){if(row.market!==snapshot.market||row.instrument!==snapshot.instrument||row.timeframe!==snapshot.timeframe||typeof row.source!=='string'||!history.source.split(',').map(item=>item.trim()).includes(row.source))throw Error('历史K线身份、市场、周期或来源不一致');const begin=row.timestamp instanceof Date?row.timestamp.getTime():Date.parse(String(row.timestamp)),end=begin+duration,published=Date.parse(String(row.published_at)),price=Number(row.close),volume=Number(row.volume);
  if(!Number.isFinite(begin)||!Number.isFinite(published)||!['number','bigint'].includes(typeof row.close)||!['number','bigint'].includes(typeof row.volume)||!Number.isFinite(price)||price<=0||!Number.isFinite(volume)||volume<0)throw Error('历史价格、成交量或时间证据无效');
  if(begin<acceptedAt||end>input.evaluateUntil||end>snapshotAsOf||end>=input.expiresAt||end>=cancelAt){excluded++;continue;}
  if(published>end||fetched>end){unavailable++;continue;}
  frames.push({time:end,price,volume});if(frames.length>200)throw Error('可回放K线超过200根上限');
 }
 if(unavailable)throw Error('K线缺少收盘时已发布并抓取的时间证据，不能按当时可用回放');
 const {snapshotId:_snapshotId,market:_market,instrument:_instrument,currency:_currency,...order}=input,result=simulateOrder({...order,frames});
 const body={version:1,modelVersion:'saved-bar-simulation-v1',market:input.market,instrument:identity.id,currency:input.currency,snapshot:{id:snapshot.id,contentHash:snapshot.contentHash,asOf:snapshot.asOf,source:history.source,timeframe:snapshot.timeframe,adjustment:history.adjustment,serverFetchedAt:history.serverFetchedAt},input:JSON.parse(JSON.stringify(input)),coverage:{eligibleBars:frames.length,excludedBars:excluded,complete:false,dataStatus:frames.length?'partial':'unavailable'},result,reason:'基于已保存历史K线的理论回放；覆盖不证明完整，以整根K线成交量及参与比例假设容量，不证明盘口、队列或实际成交。现金与持仓是用户假设，不写入模拟账户。'};
 return {...body,contentHash:digest(body)};
}
