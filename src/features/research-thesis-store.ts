import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';
import type {ResearchProject,ResearchProjectStore} from './research-projects';
import {MARKET_IDS,type MarketId} from './research-contracts';
import {sharedProjectId} from './research-collaboration-space';

type State=Pick<SQLiteStateStore,'get'|'set'|'health'|'transaction'|'appendAudit'|'getIdempotent'|'setIdempotent'>;
type ConditionKind='support'|'invalidate';
type Verdict='observed'|'not_observed'|'unknown';
type Condition={id:string;kind:ConditionKind;description:string;links:Array<{linkId:string;contentHash:string}>};
type Thesis={version:number;projectVersion:number;statement:string;conditions:Condition[]};
type Assessment={thesisVersion:number;conditionId:string;verdict:Verdict;note:string;linkIds:string[]};
type Event={revision:number;at:string;actor:string;previousHash:string|null;contentHash:string}&
  ({kind:'revise';thesis:Thesis}|{kind:'review';assessment:Assessment});
type Ledger={schemaVersion:1;market:MarketId;projectId:string;events:Event[]};
type RevisionRequest={kind:'revise';market:MarketId;projectId:string;projectVersion:number;baseVersion:number;thesis:string;conditions:Array<{kind:ConditionKind;description:string;linkIds:string[]}>};
type ReviewRequest={kind:'review';market:MarketId;projectId:string;thesisVersion:number;conditionId:string;verdict:Verdict;note:string;linkIds:string[]};
type Request=RevisionRequest|ReviewRequest;
type Bound={expectedRevision:number;expiresAt:number;previewToken:string;requestId:string;acknowledge:boolean};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v)).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const key=(market:MarketId,projectId:string)=>'research-thesis:v1:'+market+':'+projectId;
const fields=(value:unknown,keys:string[]):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(k=>keys.includes(k));
const labels=(value:unknown,max:number)=>{
  if(typeof value!=='string'||!value.trim()||value.length>max)throw Error('论点或复查文字超出长度范围');
  return value.trim();
};
function linkIds(value:unknown){
  if(!Array.isArray(value)||value.length>12||value.some(id=>typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))||new Set(value).size!==value.length)throw Error('必须选择当前项目明确固定的证据');
  return [...value] as string[];
}
function scopeId(market:unknown,projectId:unknown){
  if(!MARKET_IDS.includes(market as MarketId)||!sharedProjectId(projectId))throw Error('研究项目不存在');
  return {market:market as MarketId,projectId};
}
function version(value:unknown,min=1){
  if(typeof value!=='number'||!Number.isSafeInteger(value)||value<min)throw Error('论点或项目版本无效');
  return value;
}
function parse(value:unknown):Request{
  if(!value||typeof value!=='object'||Array.isArray(value))throw Error('论点请求字段无效');
  const v=value as Record<string,unknown>, identity=scopeId(v.market,v.projectId);
  if(v.kind==='revise'&&fields(v,['kind','market','projectId','projectVersion','baseVersion','thesis','conditions'])){
    if(!Array.isArray(v.conditions)||v.conditions.length<2||v.conditions.length>20)throw Error('请填写 2–20 条成立及失效条件');
    const conditions=v.conditions.map(row=>{
      if(!fields(row,['kind','description','linkIds'])||(row.kind!=='support'&&row.kind!=='invalidate'))throw Error('条件类型无效');
      return {kind:row.kind,description:labels(row.description,1000),linkIds:linkIds(row.linkIds)} as RevisionRequest['conditions'][number];
    });
    if(!conditions.some(c=>c.kind==='support')||!conditions.some(c=>c.kind==='invalidate'))throw Error('必须区分成立条件与失效条件');
    return {...identity,kind:'revise',projectVersion:version(v.projectVersion),baseVersion:version(v.baseVersion,0),thesis:labels(v.thesis,2500),conditions};
  }
  if(v.kind==='review'&&fields(v,['kind','market','projectId','thesisVersion','conditionId','verdict','note','linkIds'])){
    if(typeof v.conditionId!=='string'||!/^condition-[1-9][0-9]?$/.test(v.conditionId)||
      (v.verdict!=='observed'&&v.verdict!=='not_observed'&&v.verdict!=='unknown'))throw Error('条件复核身份或结果无效');
    return {...identity,kind:'review',thesisVersion:version(v.thesisVersion),conditionId:v.conditionId,verdict:v.verdict,note:labels(v.note,1600),linkIds:linkIds(v.linkIds)};
  }
  throw Error('论点请求字段无效');
}

export class ResearchThesisStore {
  private previewKey=randomBytes(32);
  constructor(private state:State,private projects:Pick<ResearchProjectStore,'read'|'referenceStates'>,private now=Date.now){}
  private project(market:MarketId,projectId:string){
    try{const p=this.projects.read(projectId);if(p.market===market)return p;}catch{}
    throw Error('研究项目不存在');
  }
  private ledger(market:MarketId,projectId:string):Ledger{
    const wrapper=this.state.get<{doc:Ledger;hash:string}>(key(market,projectId));
    if(!this.state.health.ok||(wrapper&&hash(wrapper.doc)!==wrapper.hash))throw Error('论点历史不可核验');
    const doc=wrapper?.doc??{schemaVersion:1,market,projectId,events:[]};
    if(doc.market!==market||doc.projectId!==projectId||doc.schemaVersion!==1||!Array.isArray(doc.events)||doc.events.length>500)throw Error('论点历史不可核验');
    let prior:string|null=null;
    doc.events.forEach((entry,index)=>{
      const {contentHash,...event}=entry;
      if(event.revision!==index+1||event.previousHash!==prior||hash(event)!==contentHash)throw Error('论点版本 Hash 链不可核验');
      prior=contentHash;
    });
    return doc;
  }
  private pins(project:ResearchProject,ids:string[]){
    return ids.map(id=>{
      const row=project.links.find(link=>link.linkId===id&&link.market===project.market&&link.kind!=='project-conclusion');
      if(!row||!hex.test(row.hash))throw Error('条件证据必须来自本项目的明确固定版本');
      return {linkId:id,contentHash:row.hash};
    });
  }
  private states(project:ResearchProject){
    return new Map(this.projects.referenceStates(project.id).map(row=>[row.linkId,row]));
  }
  private valid(pin:Condition['links'][number],states:ReturnType<ResearchThesisStore['states']>){
    const row=states.get(pin.linkId);
    return !!row&&row.dataStatus==='historical'&&row.changed===false&&row.pinnedHash===pin.contentHash;
  }
  private staged(input:Request){
    const {market,projectId}=input,project=this.project(market,projectId),doc=this.ledger(market,projectId);
    const revisions=doc.events.flatMap(entry=>entry.kind==='revise'?[entry.thesis]:[]);
    if(input.kind==='revise'){
      if(input.projectVersion!==project.version)throw Error('项目版本已变化，请重新预览');
      const former=revisions.at(-1)?.version??0;
      if(input.baseVersion!==former)throw Error('论点版本已变化，请重新预览');
      if(former>=40)throw Error('论点版本达到上限，保留旧记录');
      const conditions=input.conditions.map((row,index)=>({id:'condition-'+(index+1),kind:row.kind,
        description:row.description,links:this.pins(project,row.linkIds)}));
      return {doc,project,event:{kind:'revise' as const,thesis:{version:former+1,projectVersion:project.version,statement:input.thesis,conditions}}};
    }
    const thesis=revisions.find(row=>row.version===input.thesisVersion);
    const condition=thesis?.conditions.find(row=>row.id===input.conditionId);
    if(!condition)throw Error('条件版本不存在');
    const selected=condition.links.filter(link=>input.linkIds.includes(link.linkId)), states=input.linkIds.length?this.states(project):new Map();
    if(selected.length!==input.linkIds.length||input.verdict!=='unknown'&&
      (!selected.length||selected.some(pin=>!this.valid(pin,states))))throw Error('明确结论必须有同版本、可核验且未过期的条件证据');
    return {doc,project,event:{kind:'review' as const,assessment:{thesisVersion:input.thesisVersion,conditionId:input.conditionId,
      verdict:input.verdict,note:input.note,linkIds:input.linkIds}}};
  }
  private sign(actor:string,input:Request,staged:ReturnType<ResearchThesisStore['staged']>,expiresAt:number){
    return createHmac('sha256',this.previewKey).update(JSON.stringify([actor,input,staged.project.version,staged.doc.events.length,staged.event,expiresAt])).digest('hex');
  }
  preview(value:unknown,actor:string){
    if(!actor)throw Error('管理员身份无效');
    const input=parse(value);
    return this.state.transaction(()=>{
      const work=this.staged(input),expiresAt=this.now()+5*60_000;
      return {expectedRevision:work.doc.events.length,expiresAt,previewToken:this.sign(actor,input,work,expiresAt),
        projectTitle:work.project.title,event:work.event};
    });
  }
  confirm(value:unknown,actor:string,p:Bound){
    const input=parse(value);
    if(!actor||p?.acknowledge!==true||!Number.isSafeInteger(p.expectedRevision)||!Number.isSafeInteger(p.expiresAt)||
      typeof p.requestId!=='string'||!/^[A-Za-z0-9._:-]{16,100}$/.test(p.requestId)||typeof p.previewToken!=='string'||!hex.test(p.previewToken))throw Error('缺少明确确认、预览或版本');
    return this.state.transaction(()=>{
      const retry='research-thesis:'+hash([actor,p.requestId]),fingerprint=hash([input,p.expectedRevision,p.expiresAt,p.previewToken]);
      const earlier=this.state.getIdempotent<{fingerprint:string;result:Event}>(retry);
      if(earlier){if(earlier.fingerprint!==fingerprint)throw Error('幂等键冲突');return earlier.result;}
      const work=this.staged(input);
      if(work.doc.events.length!==p.expectedRevision||
        !timingSafeEqual(Buffer.from(p.previewToken,'hex'),Buffer.from(this.sign(actor,input,work,p.expiresAt),'hex')))throw Error('论点版本已变化，请重新预览');
      if(p.expiresAt<=this.now())throw Error('论点预览已过期');
      if(work.doc.events.length>=500)throw Error('论点历史已达上限');
      const at=new Date(this.now()).toISOString(), eventBody={...work.event,revision:work.doc.events.length+1,
        at,actor,previousHash:work.doc.events.at(-1)?.contentHash??null};
      const event:Event={...eventBody,contentHash:hash(eventBody)};
      const doc={...work.doc,events:[...work.doc.events,event]};
      this.state.set(key(input.market,input.projectId),{doc,hash:hash(doc)});
      this.state.appendAudit({id:randomUUID(),action:'research-thesis-'+input.kind,
        detail:JSON.stringify({actor,projectId:input.projectId,market:input.market,revision:event.revision,contentHash:event.contentHash}),at});
      this.state.setIdempotent(retry,{fingerprint,result:event});
      return event;
    });
  }
  versionLinks(market:MarketId,projectId:string){
    this.project(market,projectId);
    return this.ledger(market,projectId).events.flatMap(row=>row.kind==='revise'?[{
      id:projectId+'/thesis/'+row.thesis.version,version:row.thesis.version,statement:row.thesis.statement,
      linkIds:[...new Set(row.thesis.conditions.flatMap(condition=>condition.links.map(ref=>ref.linkId)))]
    }]:[]);
  }
  read(market:MarketId,projectId:string,revision?:number){
    scopeId(market,projectId);
    const p=this.project(market,projectId),doc=this.ledger(market,projectId);
    const versions=doc.events.flatMap(event=>event.kind==='revise'?[{version:event.thesis.version,at:event.at,contentHash:event.contentHash}]:[]);
    const effective=revision??versions.at(-1)?.version;
    const found=doc.events.find(event=>event.kind==='revise'&&event.thesis.version===effective);
    if(revision!==undefined&&!found)throw Error('论点版本不存在');
    if(!found||found.kind!=='revise')return {projectId,market,versions,thesis:null,conditions:[],summary:'unknown' as const,projectVersionChanged:false};
    const states=this.states(p);
    const verdicts=doc.events.flatMap(event=>event.kind==='review'&&event.assessment.thesisVersion===effective?[{...event.assessment,at:event.at,contentHash:event.contentHash}]:[]);
    const conditions=found.thesis.conditions.map(condition=>{
      const assessment=verdicts.filter(row=>row.conditionId===condition.id).at(-1)??null;
      const missing=condition.links.filter(pin=>!this.valid(pin,states)).map(pin=>pin.linkId);
      const status:Verdict|'needs_review'=missing.length?'needs_review':assessment?.verdict??'unknown';
      return {...condition,status,assessment,affectedLinkIds:missing};
    });
    const summary=conditions.some(row=>row.kind==='invalidate'&&row.status==='observed')?'invalidation_observed':
      conditions.every(row=>row.kind==='invalidate'?row.status==='not_observed':row.status==='observed')?'conditions_observed':'unknown';
    return {projectId,market,versions,thesis:found.thesis,conditions,summary,projectVersionChanged:p.version!==found.thesis.projectVersion};
  }
}
