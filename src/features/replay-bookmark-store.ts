import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {MarketReplayStore} from './market-replay';
import {createSavedWorkspace,type SavedWorkspace} from './decision-intelligence';
import {MARKET_IDS,type MarketId} from './research-contracts';
import {pinReplayFrame,resolvePinnedReplayFrame,type ReplayBookmarkTarget,type ReplayFramePin} from './replay-bookmark-proof';

type State=Pick<SQLiteStateStore,'get'|'set'|'health'|'transaction'|'appendAudit'|'getIdempotent'|'setIdempotent'>;
type View=ReturnType<MarketReplayStore['view']>;
type Command=ReplayBookmarkTarget&{name:string;note:string};
type Confirmation={revision:number;expiresAt:number;token:string;idempotencyKey:string;acknowledge:boolean};
type Bookmark=SavedWorkspace&{visibility:'private';filters:{replayBookmark:{schemaVersion:1;pin:ReplayFramePin;note:string}}};
type Ledger={schemaVersion:1;market:MarketId;revision:number;rows:Bookmark[]};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const safeKey=/^[a-zA-Z0-9:_-][a-zA-Z0-9:._-]{15,127}$/;
const hex=/^[a-f0-9]{64}$/;
const storageKey=(market:MarketId)=>'research-replay-bookmarks:v1:'+market;
const fields=['market','instrument','replayId','frameId','name','note'];
function marketId(value:unknown):MarketId{
 if(!MARKET_IDS.includes(value as MarketId))throw Error('书签市场无效');
 return value as MarketId;
}
function bounded(value:unknown,size:number,required=true){
 if(typeof value!=='string'||value.length>size||required&&!value.trim())throw Error('书签文字或目标身份无效');
 return value.trim();
}
function command(value:unknown):Command{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!fields.includes(key)))throw Error('书签字段无效');
 const raw=value as Record<string,unknown>;
 const instrument=bounded(raw.instrument,240),replayId=bounded(raw.replayId,200),frameId=bounded(raw.frameId,200);
 if([instrument,replayId,frameId].some(id=>/[\u0000-\u001f\u007f]/.test(id)))throw Error('书签目标身份无效');
 return {market:marketId(raw.market),instrument,replayId,frameId,name:bounded(raw.name,100),note:bounded(raw.note,2000,false)};
}

export class ReplayBookmarkStore {
 private readonly previewKey=randomBytes(32);
 constructor(private readonly state:State,private readonly view:(id:string)=>View,private readonly now=Date.now){}
 private ledger(market:MarketId):Ledger {
  marketId(market);
  const wrapped=this.state.get<{body:Ledger;contentHash:string}>(storageKey(market));
  if(!this.state.health.ok)throw Error('书签存储不可用');
  if(!wrapped)return {schemaVersion:1,market,revision:0,rows:[]};
  const doc=wrapped.body;
  if(!doc||digest(doc)!==wrapped.contentHash||doc.schemaVersion!==1||doc.market!==market||
   !Array.isArray(doc.rows)||doc.rows.length>200||doc.rows.length!==doc.revision)throw Error('书签历史不可核验');
  return doc;
 }
 private source(target:Command){
  try{return pinReplayFrame(this.view(target.replayId),target);}
  catch{throw Error('书签目标回放或固定帧不可核验');}
 }
 private token(actor:string,input:Command,pin:ReplayFramePin,revision:number,expiresAt:number){
  return createHmac('sha256',this.previewKey).update(JSON.stringify([actor,input,pin,revision,expiresAt])).digest('hex');
 }
 preview(value:unknown,actor:string){
  if(!actor)throw Error('书签管理员身份无效');
  const input=command(value);
  return this.state.transaction(()=>{
   const pin=this.source(input), revision=this.ledger(input.market).revision, expiresAt=this.now()+300_000;
   return {name:input.name,pin,revision,expiresAt,token:this.token(actor,input,pin,revision,expiresAt)};
  });
 }
 confirm(value:unknown,actor:string,c:Confirmation){
  if(!actor||c?.acknowledge!==true||!Number.isSafeInteger(c.expiresAt)||!Number.isSafeInteger(c.revision)||c.revision<0||
   typeof c.token!=='string'||!hex.test(c.token)||typeof c.idempotencyKey!=='string'||!safeKey.test(c.idempotencyKey))throw Error('书签需要明确确认、版本与幂等键');
  const input=command(value),dedupe='research-replay-bookmark:'+digest([actor,c.idempotencyKey]), fingerprint=digest([input,c.revision,c.expiresAt,c.token]);
  return this.state.transaction(()=>{
   const earlier=this.state.getIdempotent<{fingerprint:string;bookmark:Bookmark}>(dedupe);
   if(earlier){if(earlier.fingerprint!==fingerprint)throw Error('书签幂等冲突');return earlier.bookmark;}
   const doc=this.ledger(input.market), pin=this.source(input);
   if(doc.revision!==c.revision||c.expiresAt<=this.now()||
    !timingSafeEqual(Buffer.from(c.token,'hex'),Buffer.from(this.token(actor,input,pin,c.revision,c.expiresAt),'hex')))throw Error('书签预览已过期或版本变化，请重新预览');
   if(doc.rows.length>=200)throw Error('书签已达容量上限，保留原记录');
   const filters={replayBookmark:{schemaVersion:1 as const,pin,note:input.note}};
   const base=createSavedWorkspace({id:'replay_bookmark_'+randomUUID(),name:input.name,workspace:'research-lab',market:input.market,
    instrument:input.instrument,visibility:'private',filters});
   const bookmark:Bookmark={...base,filters,visibility:'private'};
   const body={...doc,revision:doc.revision+1,rows:[...doc.rows,bookmark]};
   this.state.set(storageKey(input.market),{body,contentHash:digest(body)});
   this.state.appendAudit({id:randomUUID(),at:new Date(this.now()).toISOString(),action:'research-replay-bookmark-create',
    detail:JSON.stringify({actor,market:input.market,bookmarkId:bookmark.id,manifestHash:pin.manifestHash,frameHash:pin.frameHash})});
   this.state.setIdempotent(dedupe,{fingerprint,bookmark});
   return bookmark;
  });
 }
 list(market:MarketId){
  return this.ledger(market).rows.map(({id,name,market,instrument,createdAt,filters})=>({id,name,market,instrument,createdAt,
   observedAt:filters.replayBookmark.pin.observedAt})).reverse();
 }
 read(market:MarketId,id:string){
  const bookmark=this.ledger(market).rows.find(row=>row.id===id);
  if(!bookmark)throw Error('私人回放书签不存在');
  const pin=bookmark.filters.replayBookmark.pin;
  let source:View|null=null;
  try{source=this.view(pin.replayId);}catch{}
  return {bookmark,...resolvePinnedReplayFrame(source,pin)};
 }
}
