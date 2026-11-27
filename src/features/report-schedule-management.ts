import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { SQLiteStateStore } from '../storage/sqlite-state';
import type { MarketId } from './research-contracts';
import type { ReportCadence, ReportSchedule, ReportScheduleStore } from './report-schedules';

type State = Pick<SQLiteStateStore, 'transaction'|'health'|'getIdempotent'|'setIdempotent'|'appendAudit'>;
type Schedules = Pick<ReportScheduleStore,'get'|'list'|'create'|'update'|'remove'>;
type Configuration = { linkIds:string[]; cadence:ReportCadence; timeOfDay:string };
type Command =
 | ({ kind:'create'; projectId:string } & Configuration)
 | ({ kind:'update'; id:string } & Configuration)
 | { kind:'set-enabled'; id:string; enabled:boolean }
 | { kind:'remove'; id:string };
export interface ScheduledReportProject {
  market: MarketId;
  title: string;
  version: number;
  references: Array<{linkId:string; kind:string; id:string; market:MarketId; hash:string}>;
}
type Confirm = { expectedVersion:number; expiresAt:number; token:string; requestId:string; acknowledge:boolean };
const hash = (value:unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const sha = /^[a-f0-9]{64}$/;
const clockFormat = /^([01]\d|2[0-3]):[0-5]\d$/;
const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const projectIdFormat = new RegExp('^project_'+uuid+'$');
const scheduleIdFormat = new RegExp('^report_schedule_'+uuid+'$');
const linkId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/;
const markets:MarketId[] = ['stocks','options','crypto','prediction'];

function parse(input:unknown): Command {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw Error('请选择报告计划操作');
  const row = input as Record<string,unknown>, kind=row.kind;
  const fields=(allowed:string[])=>{if(Object.keys(row).some(key=>!allowed.includes(key)))throw Error('报告计划操作有未知字段');};
  if (kind==='create'||kind==='update'){
    fields(['kind',kind==='create'?'projectId':'id','linkIds','cadence','timeOfDay']);
    const identity=kind==='create'?row.projectId:row.id;
    if(typeof identity!=='string'||!(kind==='create'?projectIdFormat:scheduleIdFormat).test(identity))throw Error('报告计划对象不存在');
    if(!Array.isArray(row.linkIds)||row.linkIds.length<2||row.linkIds.length>6||
      !row.linkIds.every(id=>typeof id==='string'&&linkId.test(id))||new Set(row.linkIds).size!==row.linkIds.length)throw Error('必须明确选择 2–6 项互不重复的固定引用');
    if(row.cadence!=='daily'&&row.cadence!=='weekly')throw Error('请选择每日或每周');
    if(typeof row.timeOfDay!=='string'||!clockFormat.test(row.timeOfDay))throw Error('请输入有效的上海时间');
    const config={linkIds:[...row.linkIds],cadence:row.cadence as ReportCadence,timeOfDay:row.timeOfDay};
    return kind==='create'?{kind,projectId:identity,...config}:{kind,id:identity,...config};
  }
  if (kind==='set-enabled'||kind==='remove'){
    fields(kind==='set-enabled'?['kind','id','enabled']:['kind','id']);
    if(typeof row.id!=='string'||!scheduleIdFormat.test(row.id))throw Error('报告计划对象不存在');
    if(kind==='remove')return {kind,id:row.id};
    if(typeof row.enabled!=='boolean')throw Error('启用状态无效');
    return {kind,id:row.id,enabled:row.enabled};
  }
  throw Error('请选择报告计划操作');
}

export class ReportScheduleManagement {
  private readonly secret = randomBytes(32);
  constructor(private state:State,private schedule:Schedules,private inspect:(projectId:string)=>ScheduledReportProject,private now=Date.now) {}

  list(market:MarketId,projectId:string) {
    this.project(market,projectId);
    return this.schedule.list().filter(row=>row.projectId===projectId);
  }
  archivedScope(market:MarketId,id:string) {
    const row=this.schedule.get(id);
    this.project(market,row.projectId);
    return row;
  }

  private project(market:MarketId,projectId:string) {
    if(!markets.includes(market)||!projectIdFormat.test(projectId))throw Error('研究项目不存在');
    const project=this.inspect(projectId);
    if(project.market!==market)throw Error('研究项目不存在');
    if(!Number.isSafeInteger(project.version)||project.version<1||!Array.isArray(project.references))throw Error('项目证据不可核验');
    return project;
  }

  private context(market:MarketId,command:Command) {
    if(!this.state.health.ok)throw Error('报告计划存储不可用');
    const current=command.kind==='create'?null:this.schedule.get(command.id);
    if(current?.deleted)throw Error('报告计划不存在');
    const projectId=command.kind==='create'?command.projectId:current!.projectId;
    const project=this.project(market,projectId);
    const requireReferences=command.kind==='create'||command.kind==='update'||command.kind==='set-enabled'&&command.enabled;
    const ids=command.kind==='create'||command.kind==='update'?command.linkIds:current!.linkIds;
    const references=requireReferences?ids.map(id=>{
      const found=project.references.find(row=>row.linkId===id);
      if(!found||!sha.test(found.hash))throw Error('固定引用不可核验，请重新选择');
      if(found.market!==market)throw Error('报告的固定引用必须属于同一市场');
      return {linkId:found.linkId,kind:found.kind,id:found.id,hash:found.hash};
    }):[];
    return {projectId,projectTitle:project.title,projectVersion:project.version,expectedVersion:current?.version??0,references,
      scheduleId:current?.id??null, cadence:command.kind==='create'||command.kind==='update'?command.cadence:current!.cadence,
      timeOfDay:command.kind==='create'||command.kind==='update'?command.timeOfDay:current!.timeOfDay,
      enabled:command.kind==='create'?true:command.kind==='remove'?false:command.kind==='set-enabled'?command.enabled:current!.enabled};
  }

  private token(value:unknown){return createHmac('sha256',this.secret).update(JSON.stringify(value)).digest('hex');}
  private requireActor(actor:string){
    if(typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('管理员身份不可核验');
  }
  preview(market:MarketId,input:unknown,actor:string) {
    this.requireActor(actor);
    const command=parse(input),context=this.context(market,command),expiresAt=this.now()+5*60_000;
    return {...context,market,kind:command.kind,expiresAt,token:this.token({market,command,actor,expiresAt,context}),
      timeZone:'Asia/Shanghai',writes:false,externalNotifications:false};
  }

  confirm(market:MarketId,input:unknown,confirmation:Confirm,actor:string):ReportSchedule {
    this.requireActor(actor);
    const command=parse(input);
    if(!markets.includes(market)||confirmation?.acknowledge!==true||!Number.isSafeInteger(confirmation.expectedVersion)||
      confirmation.expectedVersion<0||!Number.isSafeInteger(confirmation.expiresAt)||typeof confirmation.token!=='string'||!sha.test(confirmation.token)||
      typeof confirmation.requestId!=='string'||!/^[-A-Za-z0-9._:]{8,128}$/.test(confirmation.requestId))throw Error('需要明确确认、版本、预览和幂等键');
    const key='report-schedule-confirm:'+hash([actor,confirmation.requestId]);
    const fingerprint=hash({command,confirmation,actor,market});
    return this.state.transaction(()=>{
      if(!this.state.health.ok)throw Error('报告计划存储不可用');
      const retry=this.state.getIdempotent<{fingerprint:string; receiptHash:string; record:ReportSchedule}>(key);
      if(retry){
        if(retry.fingerprint!==fingerprint||retry.receiptHash!==hash(retry.record))throw Error('幂等键冲突');
        return structuredClone(retry.record);
      }
      if(this.now()>=confirmation.expiresAt)throw Error('报告计划预览已过期');
      const context=this.context(market,command);
      if(context.expectedVersion!==confirmation.expectedVersion)throw Error('报告计划版本已变化');
      const expected=this.token({market,command,actor,expiresAt:confirmation.expiresAt,context});
      if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(confirmation.token,'hex')))throw Error('项目证据或预览已变化，请重新预览');
      const record=command.kind==='create'?this.schedule.create({projectId:command.projectId,linkIds:command.linkIds,cadence:command.cadence,timeOfDay:command.timeOfDay,requestId:hash(key)}):
       command.kind==='update'?this.schedule.update(command.id,context.expectedVersion,{linkIds:command.linkIds,cadence:command.cadence,timeOfDay:command.timeOfDay}):
       command.kind==='set-enabled'?this.schedule.update(command.id,context.expectedVersion,{enabled:command.enabled}):this.schedule.remove(command.id,context.expectedVersion);
      this.state.setIdempotent(key,{fingerprint,receiptHash:hash(record),record});
      this.state.appendAudit({id:key,at:new Date(this.now()).toISOString(),action:'report-schedule-confirm-'+command.kind,
        detail:JSON.stringify({actor,market,projectId:context.projectId,id:record.id,version:record.version,contentHash:record.contentHash})});
      return record;
    });
  }
}
