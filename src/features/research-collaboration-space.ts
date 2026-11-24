import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SQLiteStateStore } from '../storage/sqlite-state';
import type { ResearchProject, ResearchProjectStore } from './research-projects';
import { authorizeResearchObject, type ResearchPrincipal, type ResearchProjectGrant, type ResearchGrantLevel, type ResearchSharedReference, type ResearchAction } from './research-collaboration-authority';

type State = Pick<SQLiteStateStore, 'get'|'set'|'health'|'transaction'|'appendAudit'|'getIdempotent'|'setIdempotent'>;
type Command = { kind: 'grant'; projectId: string; accountId: string; level: ResearchGrantLevel|null; references: ResearchSharedReference[] }
  | { kind: 'edit'; projectId: string; hypothesis: string; projectVersion: number }
  | { kind: 'comment'; projectId: string; text: string };
type Comment = { id: string; actor: string; text: string; at: string };
type Edit = { version: number; actor: string; previous: string; current: string; at: string };
type ProjectDoc = { revision: number; comments: Comment[]; edits: Edit[] };
type Confirmation = { expectedRevision: number; expiresAt: number; previewToken: string; acknowledge: boolean; requestId: string };
type Link = ResearchProject['links'][number];
const grantKey = 'research-collaboration-grants:v1';
const docKey = (id: string) => 'research-collaboration-project:v1:' + id;
const hash = (body: unknown) => createHash('sha256').update(JSON.stringify(body)).digest('hex');
const hex = /^[a-f0-9]{64}$/;
const projectIdPattern = /^project_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const accountIdPattern = /^research_account_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const requestIdPattern = /^[a-zA-Z0-9._:-]{16,120}$/;
const missing = () => Error('研究对象不存在');
function only(input: unknown, fields: string[]): input is Record<string, unknown> {
  return !!input && typeof input === 'object' && !Array.isArray(input) && Object.keys(input).every(k => fields.includes(k));
}
export function sharedProjectId(value: unknown): value is string {
  return typeof value === 'string' && projectIdPattern.test(value);
}
function bodyText(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw Error('研究内容为空或超过长度上限');
  return value.trim();
}
function parse(input: unknown): Command {
  if (!only(input, ['projectId','kind','text','hypothesis','projectVersion','accountId','level','references']) || !sharedProjectId(input.projectId)) throw missing();
  const { kind, projectId } = input;
  if (kind === 'edit' && only(input, ['kind','projectId','hypothesis','projectVersion']) && typeof input.projectVersion==='number' &&
    Number.isSafeInteger(input.projectVersion) && input.projectVersion>0) return { kind, projectId, hypothesis: bodyText(input.hypothesis,4000),projectVersion:input.projectVersion };
  if (kind === 'comment' && only(input, ['kind','projectId','text'])) return { kind, projectId, text: bodyText(input.text,2000) };
  if (kind === 'grant' && only(input,['kind','projectId','accountId','level','references'])) {
    const { accountId, level, references } = input;
    if (typeof accountId !== 'string' || !accountIdPattern.test(accountId) ||
      (level !== null && level !== 'view' && level !== 'comment' && level !== 'edit') ||
      !Array.isArray(references) || references.length > 200 || (level === null && references.length)) throw Error('授权范围无效');
    const refs = references.map(ref => {
      if (!only(ref,['linkId','contentHash']) || typeof ref.linkId !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(ref.linkId) ||
        typeof ref.contentHash !== 'string' || !hex.test(ref.contentHash)) throw Error('固定引用无效');
      return {linkId:ref.linkId, contentHash:ref.contentHash};
    }).sort((a,b)=>a.linkId.localeCompare(b.linkId));
    if (new Set(refs.map(ref=>ref.linkId)).size !== refs.length) throw Error('固定引用重复');
    return { kind, projectId, accountId, level, references: refs };
  }
  throw Error('协作操作无效');
}

export class ResearchCollaborationSpace {
  private key = randomBytes(32);
  constructor(private state: State, private projects: Pick<ResearchProjectStore,'read'|'reviseHypothesis'>,
    private accountExists: (id: string) => boolean, private now = Date.now) {}

  private get<T>(key: string, fallback: T): T {
    const row = this.state.get<{ body: T; hash: string }>(key);
    if (!this.state.health.ok || (row && hash(row.body) !== row.hash)) throw Error('协作状态不可核验');
    return row ? row.body : fallback;
  }
  private set(key: string, body: unknown) {
    this.state.set(key,{body,hash:hash(body)});
  }
  private grants() { return this.get<ResearchProjectGrant[]>(grantKey,[]); }
  private doc(id: string) { return this.get<ProjectDoc>(docKey(id),{revision:0,comments:[],edits:[]}); }
  private project(id: string) {
    if (!sharedProjectId(id)) throw missing();
    try { return this.projects.read(id); } catch { throw missing(); }
  }
  private require(principal: ResearchPrincipal, id: string, action: ResearchAction, grants: ResearchProjectGrant[]) {
    const grant = principal.role === 'collaborator' ? grants.find(g=>g.accountId===principal.accountId&&g.projectId===id) : undefined;
    if (principal.role !== 'admin' && (!grant || !authorizeResearchObject(principal,{kind:'project',market:grant.market,projectId:id},action,grant))) throw missing();
    const p = this.project(id);
    if (!authorizeResearchObject(principal,{kind:'project',market:p.market,projectId:id},action,grant)) throw missing();
    return { p, grant };
  }
  private hasReference(principal: ResearchPrincipal, p: ResearchProject, ref: Link, grant: ResearchProjectGrant|undefined, grants: ResearchProjectGrant[]): boolean {
    if (!authorizeResearchObject(principal,{kind:'reference',market:p.market,projectId:p.id,linkId:ref.linkId,contentHash:ref.hash},'view',grant)) return false;
    if (ref.kind !== 'project-conclusion') return ref.market === p.market;
    // Derived conclusions also depend on permissions in their source project.
    try {
      const source = this.require(principal,ref.id,'view',grants);
      const c = source.p.conclusions.find(row=>row.id===ref.conclusionId);
      return !!c && source.p.market===ref.market && hash(c)===ref.hash && c.references.every(r=>r.kind!=='project-conclusion' &&
        source.p.links.some(link=>link.linkId===r.linkId&&link.hash===r.hash) &&
        this.hasReference(principal,source.p,r,source.grant,grants));
    } catch { return false; }
  }
  private refs(principal: ResearchPrincipal, p: ResearchProject, grant: ResearchProjectGrant|undefined, grants: ResearchProjectGrant[]) {
    return p.links.filter(ref=>principal.role==='admin'||this.hasReference(principal,p,ref,grant,grants)).map(ref=>({
      linkId:ref.linkId,kind:ref.kind,id:ref.id,market:ref.market,hash:ref.hash,linkedAt:ref.linkedAt,sourceUpdatedAt:ref.updatedAt,
    }));
  }
  list(principal: ResearchPrincipal, query = '') {
    if (typeof query !== 'string' || query.length > 200) throw Error('搜索条件无效');
    if (principal.role !== 'collaborator') return [];
    return this.state.transaction(()=>{
      const q = query.trim().toLowerCase(), grants = this.grants();
      return grants.filter(g=>g.accountId===principal.accountId&&g.revokedAt===null).flatMap(g=>{
        try {
          const {p,grant}=this.require(principal,g.projectId,'view',grants);
          if (q && ![p.title,p.question,p.hypothesis,...this.refs(principal,p,grant,grants).map(r=>r.id)].some(s=>s.toLowerCase().includes(q))) return [];
          return [{id:p.id,market:p.market,title:p.title,level:g.level}];
        } catch { return []; }
      });
    });
  }
  read(principal: ResearchPrincipal, id: string, action?: 'view'|'export'): ReturnType<ResearchCollaborationSpace['projectProjection']>;
  read(principal: ResearchPrincipal, id: string, action: 'view'|'export', linkId: string): ReturnType<ResearchCollaborationSpace['refs']>[number];
  read(principal: ResearchPrincipal, id: string, action: 'view'|'export' = 'view', linkId?: string) {
    return this.state.transaction(()=>{
      const grants=this.grants(),{p,grant}=this.require(principal,id,action,grants);
      const references=this.refs(principal,p,grant,grants);
      if (linkId !== undefined) {
        const ref=references.find(row=>row.linkId===linkId);
        if (!ref) throw missing();
        return ref;
      }
      return this.projectProjection(p,grant,references);
    });
  }
  private projectProjection(p: ResearchProject, grant: ResearchProjectGrant|undefined, references: ReturnType<ResearchCollaborationSpace['refs']>) {
    const { id,market,title,question,hypothesis,counterEvidence,acceptance,version }=p;
    // Original conclusions/reviews/timeline can contain unshared evidence. Only project fields,
    // collaborative comments and explicitly granted reference metadata enter this projection.
    return {id,market,title,question,hypothesis,counterEvidence,acceptance,version,level:grant?.level??'edit',
      references,comments:this.doc(id).comments.map(comment=>grant ? {...comment,actor:null} : comment)};
  }
  adminProject(principal: ResearchPrincipal, id: string) {
    const grants=this.grants(),{p}=this.require(principal,id,'manage',grants);
    return {...this.projectProjection(p,undefined,this.refs(principal,p,undefined,grants)),grants:grants.filter(g=>g.projectId===id&&g.revokedAt===null)};
  }
  private scope(principal: ResearchPrincipal, actor: string, cmd: Command) {
    if (!actor || (principal.role==='collaborator'&&principal.accountId!==actor)) throw missing();
    const grants=this.grants(), {p,grant}=this.require(principal,cmd.projectId,cmd.kind==='grant'?'manage':cmd.kind,grants);
    if (cmd.kind==='grant' && (!this.accountExists(cmd.accountId) || cmd.references.some(ref=>
      !p.links.some(link=>link.linkId===ref.linkId&&link.hash===ref.contentHash)))) throw missing();
    const doc=this.doc(p.id);
    return { p, grants, doc, binding: {projectVersion:p.version,revision:doc.revision,grant:grant??null} };
  }
  private sign(actor:string, cmd:Command, binding:unknown, expiresAt:number) {
    return createHmac('sha256',this.key).update(JSON.stringify({actor,cmd,binding,expiresAt})).digest('hex');
  }
  preview(principal: ResearchPrincipal, actor: string, input: unknown) {
    const cmd=parse(input);
    return this.state.transaction(()=>{
      const {p,doc,binding}=this.scope(principal,actor,cmd);
      if(cmd.kind==='edit'&&cmd.projectVersion!==p.version)throw Error('项目版本已变化，请刷新后重新预览');
      const expiresAt=this.now()+5*60_000;
      return {expectedRevision:doc.revision,expiresAt,previewToken:this.sign(actor,cmd,binding,expiresAt),
        summary:{projectTitle:p.title,kind:cmd.kind,...(cmd.kind==='grant'?{level:cmd.level,referenceCount:cmd.references.length}:{})}};
    });
  }
  confirm(principal: ResearchPrincipal, actor: string, input: unknown, proof: Confirmation) {
    const cmd=parse(input);
    if (proof?.acknowledge!==true || typeof proof.requestId!=='string' || !requestIdPattern.test(proof.requestId) ||
      !Number.isSafeInteger(proof.expectedRevision) || !Number.isSafeInteger(proof.expiresAt) ||
      typeof proof.previewToken!=='string' || !hex.test(proof.previewToken)) throw Error('缺少有效预览、版本或明确确认');
    return this.state.transaction(()=>{
      const {p,grants,doc,binding}=this.scope(principal,actor,cmd);
      const key='research-collab:'+hash([principal.role,actor,proof.requestId]);
      const fingerprint=hash([cmd,proof.expectedRevision,proof.expiresAt,proof.previewToken]);
      const prior=this.state.getIdempotent<{ fingerprint: string; result: {revision:number;projectId:string} }>(key);
      if (prior) {
        if (prior.fingerprint!==fingerprint) throw Error('幂等键已用于其他请求');
        return prior.result;
      }
      if(cmd.kind==='edit'&&cmd.projectVersion!==p.version)throw Error('项目版本已变化，请刷新后重新预览');
      if (proof.expectedRevision!==doc.revision || !timingSafeEqual(Buffer.from(proof.previewToken,'hex'),Buffer.from(this.sign(actor,cmd,binding,proof.expiresAt),'hex'))) throw Error('协作版本已变化，请重新预览');
      if (this.now()>=proof.expiresAt) throw Error('协作预览已过期');
      const at=new Date(this.now()).toISOString(), revision=doc.revision+1;
      if (cmd.kind==='grant') {
        const next=grants.filter(g=>g.projectId!==p.id||g.accountId!==cmd.accountId);
        if (cmd.level) next.push({projectId:p.id,market:p.market,accountId:cmd.accountId,level:cmd.level,revokedAt:null,references:cmd.references});
        if (next.length>2000) throw Error('协作授权目录已满');
        this.set(grantKey,next);
      } else if (cmd.kind==='comment') {
        if (doc.comments.length>=200) throw Error('项目评论已达上限');
        doc.comments.push({id:randomUUID(),actor,text:cmd.text,at});
      } else {
        if (doc.edits.length>=200) throw Error('项目修订已达上限');
        const updated=this.projects.reviseHypothesis(p.id,p.version,cmd.hypothesis);
        doc.edits.push({version:updated.version,previous:p.hypothesis,current:updated.hypothesis,actor,at});
      }
      this.set(docKey(p.id),{...doc,revision});
      this.state.appendAudit({id:'research-collaboration:'+randomUUID(),action:'research-collaboration-'+cmd.kind,
        at,detail:JSON.stringify({actor,projectId:p.id,revision,
          ...(cmd.kind==='grant'?{accountId:cmd.accountId,level:cmd.level,references:cmd.references}:{})})});
      const result={projectId:p.id,revision};
      this.state.setIdempotent(key,{fingerprint,result});
      return result;
    });
  }
}
