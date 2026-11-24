import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import {MARKET_IDS,type MarketId} from './research-contracts';
import {compileCustomIndicator,type IndicatorUnit} from './custom-indicator-formula';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'appendAudit'|'health'|'getIdempotent'|'setIdempotent'>;
type Kind='indicator'|'adapter';
type Base={id:string;title:string;market:MarketId;version:number;createdAt:string};
type Indicator=Base&{kind:'indicator';data:{formula:string;engine:string;unit:IndicatorUnit;formulaHash:string}};
type Adapter=Base&{kind:'adapter';data:{source:'saved-bars@1';instrument:string|null;timeframes:string[]}};
type Spec=Indicator|Adapter;
type Command={baseVersion:number}&Omit<Base,'version'|'createdAt'>&(
  {kind:'indicator';formula:string}|
  {kind:'adapter';source:'saved-bars@1';instrument:string|null;timeframes:string[]}
);
type Versioned=(Indicator|Adapter)&{contentHash:string;parentHash:string|null};
type Confirm={expectedRevision:number;expiresAt:number;previewToken:string;requestId:string;acknowledge:boolean};
const key='custom-indicator-and-adapter-versions:v1';
const sha=/^[a-f0-9]{64}$/;
const name=/^[a-z0-9][a-z0-9-]{2,49}$/;
const frame=/^[1-9][0-9]{0,2}[mhdwMy]$/;
const digest=(body:unknown)=>createHash('sha256').update(JSON.stringify(body)).digest('hex');
const exact=(o:Record<string,unknown>,fields:string[])=>Object.keys(o).every(field=>fields.includes(field));
const baseKeys=['kind','id','title','market','baseVersion'];

export class CustomIndicatorStore {
  private previewKey=randomBytes(32);
  constructor(private state:State,private knownInstrument:(id:string,market:MarketId)=>boolean,private now=Date.now){}
  private doc() {
    const wrapped=this.state.get<{body:{revision:number;rows:Versioned[]};hash:string}>(key);
    if(!this.state.health.ok||(wrapped&&digest(wrapped.body)!==wrapped.hash))throw Error('指标版本目录不可核验');
    return wrapped?.body??{revision:0,rows:[]};
  }
  private command(input:unknown):Command {
    if(!input||typeof input!=='object'||Array.isArray(input))throw Error('版本字段无效');
    const v=input as Record<string,unknown>, {id,title,market,baseVersion}=v;
    if(typeof id!=='string'||!name.test(id)||typeof title!=='string'||!title.trim()||title.length>100||
      typeof market!=='string'||!MARKET_IDS.includes(market as MarketId)||typeof baseVersion!=='number'||
      !Number.isSafeInteger(baseVersion)||baseVersion<0||baseVersion>=30)throw Error('标识、市场或基础版本字段无效');
    const base={id,title:title.trim(),market:market as MarketId,baseVersion};
    if(v.kind==='indicator'&&exact(v,[...baseKeys,'formula'])){
      const {source}=compileCustomIndicator(v.formula);
      return {...base,kind:'indicator',formula:source};
    }
    if(v.kind==='adapter'&&exact(v,[...baseKeys,'source','instrument','timeframes'])){
      if(v.source!=='saved-bars@1'||!Array.isArray(v.timeframes)||!v.timeframes.length||v.timeframes.length>12||
        !v.timeframes.every(f=>typeof f==='string'&&frame.test(f))||new Set(v.timeframes).size!==v.timeframes.length)throw Error('适配器只能选内建保存快照及明确周期');
      if(v.instrument!==null&&(typeof v.instrument!=='string'||v.instrument.length>200||!this.knownInstrument(v.instrument,base.market)))throw Error('适配器标的身份未核验');
      return {...base,kind:'adapter',source:v.source,instrument:v.instrument as string|null,timeframes:v.timeframes.slice().sort()};
    }
    throw Error('适配器或指标字段无效，不接受 URL、代码或其他设置');
  }
  private scope(cmd:Command) {
    const doc=this.doc();
    const last=doc.rows.filter(row=>row.market===cmd.market&&row.kind===cmd.kind&&row.id===cmd.id).at(-1)??null;
    if(cmd.baseVersion!==(last?.version??0))throw Error('固定版本已变化，请重新预览');
    return {doc,last};
  }
  private sign(cmd:Command,actor:string,revision:number,expiresAt:number){
    return createHmac('sha256',this.previewKey).update(JSON.stringify([cmd,actor,revision,expiresAt])).digest('hex');
  }
  preview(input:unknown,actor:string){
    if(!actor)throw Error('管理员身份无效');
    const cmd=this.command(input),{doc}=this.scope(cmd),expiresAt=this.now()+5*60_000;
    return {expectedRevision:doc.revision,expiresAt,previewToken:this.sign(cmd,actor,doc.revision,expiresAt),title:cmd.title,
      version:cmd.baseVersion+1,unit:cmd.kind==='indicator'?compileCustomIndicator(cmd.formula).unit:null};
  }
  confirm(input:unknown,actor:string,proof:Confirm):Versioned{
    if(!actor||proof?.acknowledge!==true||!Number.isSafeInteger(proof.expectedRevision)||!Number.isSafeInteger(proof.expiresAt)||
      typeof proof.requestId!=='string'||!/^[a-zA-Z0-9._:-]{16,120}$/.test(proof.requestId)||typeof proof.previewToken!=='string'||!sha.test(proof.previewToken))throw Error('缺少有效版本或明确确认');
    const cmd=this.command(input);
    return this.state.transaction(()=>{
      const retryKey='custom-indicator-version:'+digest([actor,proof.requestId]);
      const fingerprint=digest([cmd,proof.expectedRevision,proof.expiresAt,proof.previewToken]);
      const prior=this.state.getIdempotent<{fingerprint:string;result:Versioned}>(retryKey);
      if(prior){
        if(prior.fingerprint!==fingerprint)throw Error('幂等键已用于其他设置');
        return prior.result;
      }
      const {doc,last}=this.scope(cmd);
      if(proof.expectedRevision!==doc.revision||!timingSafeEqual(Buffer.from(proof.previewToken,'hex'),
        Buffer.from(this.sign(cmd,actor,doc.revision,proof.expiresAt),'hex')))throw Error('版本已变化，请重新预览');
      if(proof.expiresAt<=this.now())throw Error('版本预览已过期');
      if(doc.rows.length>=500)throw Error('版本目录已达上限，旧版本未删除');
      const {id,market,title,kind}=cmd,base={id,market,title,version:cmd.baseVersion+1,createdAt:new Date(this.now()).toISOString()};
      let spec:Spec;
      if(cmd.kind==='indicator'){
        const {engine,unit,formulaHash}=compileCustomIndicator(cmd.formula);
        spec={...base,kind:'indicator',data:{formula:cmd.formula,engine,unit,formulaHash}};
      }else spec={...base,kind:'adapter',data:{source:cmd.source,instrument:cmd.instrument,timeframes:cmd.timeframes}};
      const raw={...spec,parentHash:last?.contentHash??null},result={...raw,contentHash:digest(raw)};
      const body={revision:doc.revision+1,rows:[...doc.rows,result]};
      this.state.set(key,{body,hash:digest(body)});
      this.state.appendAudit({id:randomUUID(),action:kind==='indicator'?'indicator-version-saved':'indicator-adapter-saved',
        detail:JSON.stringify({actor,kind,id,market,version:result.version,contentHash:result.contentHash}),at:base.createdAt});
      this.state.setIdempotent(retryKey,{fingerprint,result});
      return result;
    });
  }
  list(market:MarketId){
    if(!MARKET_IDS.includes(market))throw Error('市场无效');
    return this.doc().rows.filter(row=>row.market===market).reverse();
  }
  get(kind:Kind,market:MarketId,id:string,version:number){
    const row=this.doc().rows.find(row=>row.kind===kind&&row.market===market&&row.id===id&&row.version===version);
    if(!row)throw Error('固定版本不存在');
    const {contentHash,...body}=row;
    if(contentHash!==digest(body))throw Error('固定版本不可核验');
    return row;
  }
}
