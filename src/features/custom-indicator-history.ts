import {createHash} from 'node:crypto';
import type {DataLakeCatalog} from '../storage/data-lake';
import type {MarketId} from './research-contracts';
import type {CustomIndicatorStore} from './custom-indicator-store';
import {compileCustomIndicator,evaluateCustomIndicator,type IndicatorBar} from './custom-indicator-formula';

type Catalog=Pick<DataLakeCatalog,'getSnapshot'|'listSnapshots'|'readSnapshotBarsExact'|'readWorkflowSnapshot'|'resolveInstrument'|'listPartitions'>;
type VersionRef={id:string;version:number};
type Request={snapshotId:string;adapter:VersionRef|null;maxRows:number}&({definition:VersionRef;formula?:never}|{definition?:never;formula:string});
const idCheck=/^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/;
function exact(value:unknown,keys:string[]):value is Record<string,unknown>{
  return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
}
export function customIndicatorVersionRef(value:unknown):VersionRef{
  if(!exact(value,['id','version'])||typeof value.id!=='string'||!idCheck.test(value.id)||typeof value.version!=='number'||
    !Number.isSafeInteger(value.version)||value.version<1||value.version>30)throw Error('需要明确的固定版本');
  return {id:value.id,version:value.version};
}
function request(value:unknown):Request{
  if(!exact(value,['snapshotId','adapter','formula','definition','maxRows'])||typeof value.snapshotId!=='string'||
    !idCheck.test(value.snapshotId)||(value.formula===undefined)===(value.definition===undefined))throw Error('历史预览字段无效');
  const count=value.maxRows??300;
  if(typeof count!=='number'||!Number.isInteger(count)||count<1||count>5000)throw Error('历史行数预算为 1–5000');
  const base={snapshotId:value.snapshotId,adapter:value.adapter==null?null:customIndicatorVersionRef(value.adapter),maxRows:count};
  if(value.definition!==undefined)return {...base,definition:customIndicatorVersionRef(value.definition)};
  return {...base,formula:compileCustomIndicator(value.formula).source};
}
function time(value:unknown){
  const stamp=value instanceof Date?value.getTime():typeof value==='string'?Date.parse(value):NaN;
  if(!Number.isFinite(stamp))throw Error('快照中的时间不可核验');
  return stamp;
}
const number=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:null;
export class CustomIndicatorHistory {
  constructor(private catalog:Catalog,private versions:Pick<CustomIndicatorStore,'get'>){}
  private adapter(market:MarketId,value:VersionRef|null){
    if(!value)return null;
    const adapter=this.versions.get('adapter',market,value.id,value.version);
    if(adapter.kind!=='adapter'||adapter.data.source!=='saved-bars@1')throw Error('适配器版本不可用');
    return adapter;
  }
  choices(market:MarketId,adapter:VersionRef|null){
    const profile=this.adapter(market,adapter);
    return this.catalog.listSnapshots({market,limit:100}).filter(s=>!profile||profile.data.timeframes.includes(s.timeframe)).
      flatMap(snapshot=>{
        // List saved catalog identities without touching source files.
        const allowed=profile?.data.instrument;
        const sameSymbol=allowed==null||this.catalog.resolveInstrument(market,snapshot.instrument)?.id===allowed;
        return sameSymbol?[{id:snapshot.id,label:snapshot.instrument+' · '+snapshot.timeframe+' · '+snapshot.asOf,contentHash:snapshot.contentHash}]:[];
      });
  }
  async preview(market:MarketId,value:unknown){
    const input=request(value),profile=this.adapter(market,input.adapter);
    const saved=input.definition?this.versions.get('indicator',market,input.definition.id,input.definition.version):null;
    if(saved&&saved.kind!=='indicator')throw Error('指标版本不可用');
    const source=saved?.kind==='indicator'?saved.data.formula:input.formula;
    const formula=compileCustomIndicator(source);
    if(saved?.kind==='indicator'&&(saved.data.formulaHash!==formula.formulaHash||saved.data.engine!==formula.engine))throw Error('指标版本的算式或计算版本不可用');
    const snapshot=this.catalog.getSnapshot(input.snapshotId);
    if(!snapshot||snapshot.market!==market||snapshot.dataset!=='bars')throw Error('同市场保存快照不存在');
    const partitionIds=new Set(snapshot.partitionId.split(','));
    const counts=this.catalog.listPartitions().filter(p=>partitionIds.has(p.id)).map(p=>p.rowCount);
    if(!counts.length||counts.length!==partitionIds.size||counts.some(count=>!Number.isSafeInteger(count)||count<0)||
      counts.reduce((total,count)=>total+count,0)>25_000)throw Error('历史素材的归档行数不可核验或超出 25,000 行读入预算');
    const proof=this.catalog.readWorkflowSnapshot(market,snapshot.id);
    if(!proof||proof.contentHash!==snapshot.contentHash)throw Error('快照固定文件不可核验');
    if(profile&&(!profile.data.timeframes.includes(snapshot.timeframe)||
      (profile.data.instrument!=null&&profile.data.instrument!==proof.instrument)))throw Error('快照周期或标的超出适配器范围');
    const read=await this.catalog.readSnapshotBarsExact(snapshot),verified=this.catalog.readWorkflowSnapshot(market,snapshot.id);
    if(read.dataStatus!=='historical'||verified?.verificationHash!==proof.verificationHash||!read.rows.length)throw Error('保存快照已变化或无可用的历史行');
    const cutoff=time(snapshot.asOf),rows=read.rows.slice(-input.maxRows);
    const bars:IndicatorBar[]=rows.map(row=>{
      const at=time(row.timestamp),published=time(row.published_at);
      if(at>cutoff||published>cutoff)throw Error('快照中含截止之后的记录');
      return {time:new Date(at).toISOString(),open:number(row.open),high:number(row.high),low:number(row.low),close:number(row.close),volume:number(row.volume)};
    });
    const form=evaluateCustomIndicator(formula.source,bars);
    const result={...form,definition:saved?{id:saved.id,version:saved.version,hash:saved.contentHash}:null,
      adapter:profile?{id:profile.id,version:profile.version,hash:profile.contentHash}:{id:'saved-bars@1',version:1,hash:null},
      data:{snapshotId:snapshot.id,asOf:snapshot.asOf,timeframe:snapshot.timeframe,snapshotHash:snapshot.contentHash,
        instrument:proof.instrument,market,verificationHash:proof.verificationHash,currency:read.currency,adjustment:read.adjustment,
        archiveRows:read.rows.length,omittedRows:read.rows.length-bars.length,source:read.source},
      reason:'仅计算已保存的历史快照。窗口按连续的保存行计算，缺少观测或未知币种保留原样；不补采集、不创建交易。'};
    return {...result,contentHash:createHash('sha256').update(JSON.stringify(result)).digest('hex')};
  }
}
