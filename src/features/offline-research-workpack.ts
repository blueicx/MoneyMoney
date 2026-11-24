import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SQLiteStateStore } from '../storage/sqlite-state';
import type { ResearchProject } from './research-projects';
import { MARKET_IDS, type MarketId } from './research-contracts';
import { sharedProjectId } from './research-collaboration-space';

type State = Pick<SQLiteStateStore,'transaction'|'get'|'set'|'health'|'appendAudit'|'getIdempotent'|'setIdempotent'>;
type EntryKind = 'project'|'snapshot'|'chart'|'report';
export type OfflineWorkpackEntry = { entryId:string; kind:Exclude<EntryKind,'project'>; label:string; sourceId:string; sourceHash:string; body:unknown };
export type OfflineWorkpackManifestEntry = { entryId:string; kind:EntryKind; label:string; sourceId:string; sourceHash:string; bodyHash:string };
type Manifest = {
  schemaVersion:1; kind:'research-workpack-manifest'; id:string; createdAt:string;
  project:{id:string;market:MarketId;version:number};
  build:{commit:string;version:string}; entries:OfflineWorkpackManifestEntry[]; omitted:string[];
};
type Annotation = { id:string; entryId:string; text:string };
type AnnotationImport = { manifest:Manifest; signature:string; annotations:Annotation[] };
type InboxRecord = {id:string; manifest:Manifest; exportedSignature:string; annotations:Annotation[]; conflicts:string[]; receivedAt:string};
type Inbox = {revision:number; records:InboxRecord[]};
type Preview = {expectedRevision:number; expiresAt:number; previewToken:string; conflicts:string[]; duplicates:number; fresh:number; projectVersion:number};
type Confirm = Pick<Preview,'expectedRevision'|'expiresAt'|'previewToken'> & {requestId:string;acknowledge:boolean;acceptConflicts?:boolean};
interface Dependencies {
  readProject(id:string):ResearchProject;
  key:Buffer;
  build():{commit:string;version:string};
  sourceState?(value:OfflineWorkpackManifestEntry,project:ResearchProject):'matches'|'changed'|'unknown';
  now?:()=>number;
}
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hex=/^[a-f0-9]{64}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const tokenKey=/^[a-zA-Z0-9._:-]{16,120}$/;
const sourceIdPattern=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,239}$/;
const entryIdPattern=/^(?:project|(?:snapshot|chart|report)-[1-9][0-9]?)$/;
const docKey=(id:string)=>'offline-research-workpack-inbox:v1:'+id;
const MAX_DOCUMENT_BYTES=3*1024*1024, MAX_IMPORT_BYTES=60*1024;
function only(input:unknown,fields:string[]):input is Record<string,unknown>{
  return !!input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(key=>fields.includes(key));
}
function rangeText(value:unknown,max:number):value is string{
  return typeof value==='string'&&value.trim().length>0&&value.length<=max;
}
function safeEqual(a:string,b:string){
  return hex.test(a)&&hex.test(b)&&timingSafeEqual(Buffer.from(a,'hex'),Buffer.from(b,'hex'));
}
function jsonSize(v:unknown){return Buffer.byteLength(JSON.stringify(v),'utf8');}

/** Server-signed, read-only bundle assembly plus append-only receipt of returned notes. */
export class OfflineResearchWorkpack {
  private readonly previewKey=randomBytes(32);
  private readonly now:()=>number;
  constructor(private state:State,private deps:Dependencies){
    if(deps.key.length<32)throw Error('离线工作包签名密钥不足');
    this.now=deps.now||Date.now;
  }
  private signature(manifest:Manifest){
    return createHmac('sha256',this.deps.key).update('offline-research-workpack-origin:v1\n'+JSON.stringify(manifest)).digest('hex');
  }
  private project(id:string,market:MarketId){
    try{const p=this.deps.readProject(id);if(!p||p.id!==id||p.market!==market)throw Error();return p;}
    catch{throw Error('研究项目不存在');}
  }
  pack(project:ResearchProject,entries:OfflineWorkpackEntry[]){
    return this.state.transaction(()=>{
      const current=this.project(project.id,project.market);
      if(current.version!==project.version)throw Error('项目版本已变化，请重新选择资料');
      if(entries.length>12||new Set(entries.map(entry=>entry.entryId)).size!==entries.length||entries.some(entry=>
        !entryIdPattern.test(entry.entryId)||!entry.entryId.startsWith(entry.kind+'-')||!rangeText(entry.label,240)||
        !sourceIdPattern.test(entry.sourceId)||!hex.test(entry.sourceHash)))throw Error('工作包选择无效');
      const {id,market,version,title,question,hypothesis,counterEvidence,acceptance,createdAt,updatedAt}=current;
      const body={id,market,version,title,question,hypothesis,counterEvidence,acceptance,createdAt,updatedAt};
      const projectHash=digest(body), stamp=this.deps.build();
      const manifest:Manifest={schemaVersion:1,kind:'research-workpack-manifest',id:randomUUID(),createdAt:new Date(this.now()).toISOString(),
        project:{id,market,version},build:{commit:/^[a-f0-9]{40}$/.test(stamp.commit)?stamp.commit:'unknown',
          version:rangeText(stamp.version,80)?stamp.version:'unknown'},
        entries:[{entryId:'project',kind:'project',label:title,sourceId:id,sourceHash:projectHash,bodyHash:projectHash},
          ...entries.map(e=>({entryId:e.entryId,kind:e.kind,label:e.label,sourceId:e.sourceId,sourceHash:e.sourceHash,bodyHash:digest(e.body)}))],
        omitted:['未选证据', '未选项目及私人引用', '交易、账户与模型凭据', '可执行环境及现场行情',
          ...(['snapshot','chart','report'] as const).filter(kind=>!entries.some(row=>row.kind===kind)).map(kind=>'未选择：'+({snapshot:'快照',chart:'静态图表',report:'复盘报告'}[kind]))]};
      const result={manifest,signature:this.signature(manifest),
        documents:[{entryId:'project',body},...entries.map(e=>({entryId:e.entryId,body:e.body}))]};
      if(jsonSize(result)>MAX_DOCUMENT_BYTES)throw Error('工作包大小超过上限');
      return result;
    });
  }
  private imported(input:unknown):AnnotationImport{
    if(!only(input,['manifest','signature','annotations'])||jsonSize(input)>MAX_IMPORT_BYTES||
      typeof input.signature!=='string'||!hex.test(input.signature)||!Array.isArray(input.annotations)||
      !input.annotations.length||input.annotations.length>30)throw Error('批注文件格式或大小无效');
    const m=input.manifest;
    if(!only(m,['schemaVersion','kind','id','createdAt','project','build','entries','omitted'])||
      m.kind!=='research-workpack-manifest'||m.schemaVersion!==1||typeof m.id!=='string'||!uuid.test(m.id)||
      !only(m.project,['id','market','version'])||!sharedProjectId(m.project.id)||!MARKET_IDS.includes(m.project.market as MarketId)||
      typeof m.project.version!=='number'||!Number.isSafeInteger(m.project.version)||m.project.version<1||
      !Array.isArray(m.entries)||!m.entries.length||m.entries.length>13)throw Error('原始清单无效');
    const manifest=m as unknown as Manifest;
    if(!safeEqual(input.signature,this.signature(manifest)))throw Error('原始工作包签名不可核验');
    const ids=new Set(manifest.entries.map(entry=>entry.entryId));
    const annotations=input.annotations.map(a=>{
      if(!only(a,['id','entryId','text'])||typeof a.id!=='string'||!uuid.test(a.id)||
        typeof a.entryId!=='string'||!entryIdPattern.test(a.entryId)||!ids.has(a.entryId)||!rangeText(a.text,1500))throw Error('批注目标、身份或正文无效');
      return {id:a.id,entryId:a.entryId,text:a.text.trim()};
    });
    if(new Set(annotations.map(a=>a.id)).size!==annotations.length)throw Error('批注编号重复');
    return {manifest,signature:input.signature,annotations};
  }
  private inbox(id:string):Inbox{
    const saved=this.state.get<{data:Inbox; hash:string}>(docKey(id));
    if(!this.state.health.ok||(saved&&digest(saved.data)!==saved.hash))throw Error('批注历史不可核验');
    return saved?.data??{revision:0,records:[]};
  }
  private scope(input:AnnotationImport){
    const {project:origin,entries,id}=input.manifest,p=this.project(origin.id,origin.market), inbox=this.inbox(origin.id);
    const conflicts=p.version===origin.version?[]:['project-version-changed'];
    const checked=new Map<string,'matches'|'changed'|'unknown'>();
    for(const entry of entries){
      if(entry.kind==='project')continue;
      const key=JSON.stringify([entry.kind==='report'?'report':'snapshot',entry.sourceId,entry.sourceHash]);
      const status=checked.get(key)??this.deps.sourceState?.(entry,p)??'unknown';
      checked.set(key,status);
      if(status!=='matches')conflicts.push(entry.entryId+':'+status);
    }
    const saved=new Map(inbox.records.flatMap(row=>row.annotations.map(a=>[a.id,{manifestId:row.manifest.id,annotation:a}] as const)));
    const fresh=input.annotations.filter(note=>{
      const old=saved.get(note.id);
      if(!old)return true;
      if(old.manifestId!==id||digest(old.annotation)!==digest(note))throw Error('相同批注身份存在内容冲突');
      return false;
    });
    return {p,inbox,conflicts,fresh,duplicates:input.annotations.length-fresh.length};
  }
  private sign(actor:string,input:AnnotationImport,scope:ReturnType<OfflineResearchWorkpack['scope']>,expiresAt:number){
    return createHmac('sha256',this.previewKey).update(JSON.stringify([actor,digest(input),scope.p.version,scope.inbox.revision,scope.conflicts,scope.duplicates,expiresAt])).digest('hex');
  }
  preview(value:unknown,actor:string):Preview{
    if(!actor)throw Error('管理员身份无效');
    const input=this.imported(value);
    return this.state.transaction(()=>{
      const scope=this.scope(input),expiresAt=this.now()+5*60_000;
      return {expectedRevision:scope.inbox.revision,expiresAt,previewToken:this.sign(actor,input,scope,expiresAt),
        conflicts:scope.conflicts,duplicates:scope.duplicates,fresh:scope.fresh.length,projectVersion:scope.p.version};
    });
  }
  confirm(value:unknown,actor:string,proof:Confirm){
    if(!actor||proof?.acknowledge!==true||!Number.isSafeInteger(proof.expectedRevision)||!Number.isSafeInteger(proof.expiresAt)||
      typeof proof.requestId!=='string'||!tokenKey.test(proof.requestId)||typeof proof.previewToken!=='string'||!hex.test(proof.previewToken))throw Error('缺少有效预览、版本或明确确认');
    const input=this.imported(value);
    return this.state.transaction(()=>{
      const scope=this.scope(input),key='offline-workpack-import:'+digest([actor,proof.requestId]);
      const fingerprint=digest([input,proof.expectedRevision,proof.expiresAt,proof.previewToken,proof.acceptConflicts===true]);
      const prior=this.state.getIdempotent<{fingerprint:string;result:{id:string;added:number;revision:number}}>(key);
      if(prior){
        if(prior.fingerprint!==fingerprint)throw Error('幂等键已用于其他请求');
        return prior.result;
      }
      if(this.now()>=proof.expiresAt)throw Error('批注预览已过期');
      if(proof.expectedRevision!==scope.inbox.revision||!safeEqual(proof.previewToken,this.sign(actor,input,scope,proof.expiresAt)))throw Error('批注版本已变化，请重新预览');
      if(scope.conflicts.length&&proof.acceptConflicts!==true)throw Error('请明确确认版本冲突，再追加原版本批注');
      if(!scope.fresh.length)throw Error('没有未保存的批注');
      if(scope.inbox.records.length>=100)throw Error('批注历史已达上限，原记录未覆盖');
      const at=new Date(this.now()).toISOString(),id=randomUUID(),revision=scope.inbox.revision+1;
      const record:InboxRecord={id,manifest:input.manifest,exportedSignature:input.signature,annotations:scope.fresh,conflicts:scope.conflicts,receivedAt:at};
      const data:Inbox={revision,records:[...scope.inbox.records,record]};
      this.state.set(docKey(scope.p.id),{data,hash:digest(data)});
      this.state.appendAudit({id,action:'offline-research-workpack-import',detail:JSON.stringify({actor,id,projectId:scope.p.id,
        manifestId:input.manifest.id,exportedVersion:input.manifest.project.version,revision,added:scope.fresh.length}),at});
      const result={id,added:scope.fresh.length,revision};
      this.state.setIdempotent(key,{fingerprint,result});
      return result;
    });
  }
  list(projectId:string,market:MarketId){
    return this.state.transaction(()=>{this.project(projectId,market);return this.inbox(projectId).records.slice().reverse();});
  }
}
