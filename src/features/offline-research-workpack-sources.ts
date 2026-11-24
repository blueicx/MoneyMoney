import { createHash } from 'node:crypto';
import type { DataLakeCatalog } from '../storage/data-lake';
import { verifyEvidenceSnapshotHash, type EvidenceSnapshot } from './decision-intelligence';
import type { ResearchProject } from './research-projects';
import { buildProjectReport } from './project-retrospective-report';
import { buildProjectRetrospective } from './research-assistance';
import type { OfflineWorkpackEntry,OfflineWorkpackManifestEntry } from './offline-research-workpack';

type Catalog=Pick<DataLakeCatalog,'getSnapshot'|'listSnapshots'|'readSnapshotBarsExact'|'readWorkflowSnapshot'>;
const safeId=/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,197}$/;
const excluded=/token|secret|password|cookie|credential|(?:api|private|consumer)[_-]?key|authorization|session[_-]?id|connection[_-]?string|^__proto__$|^constructor$|^prototype$/i;
const rowLimit=1500,chartLimit=360;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function subset(input:unknown,cap:number){
  if(!Array.isArray(input)||input.length>cap||new Set(input).size!==input.length||
    !input.every(id=>typeof id==='string'&&safeId.test(id)))throw Error('离线资料选择无效');
  return input as string[];
}
function scrub(value:unknown,depth=0):void{
  if(depth>15)throw Error('证据字段超过嵌套上限');
  if(typeof value==='string'&&value.length>4000)throw Error('证据字段过长');
  if(typeof value==='number'&&!Number.isFinite(value))throw Error('证据数值无效');
  if(Array.isArray(value)){if(value.length>1500)throw Error('证据列表过长');for(const v of value)scrub(v,depth+1);return;}
  if(value&&typeof value==='object')for(const [key,item] of Object.entries(value)){
    if(excluded.test(key))throw Error('所选原始证据含敏感字段，未打包');
    scrub(item,depth+1);
  }
}
export class OfflineWorkpackSources {
  constructor(private catalog:Catalog,private evidence:(id:string)=>EvidenceSnapshot|null){}
  choices(project:ResearchProject){
    return {evidence:project.links.filter(r=>r.kind==='evidence'&&r.market===project.market).map(r=>({id:r.linkId,label:r.id,hash:r.hash})),
      snapshots:this.catalog.listSnapshots({market:project.market,limit:60}).map(r=>({id:r.id,label:r.instrument+' · '+r.timeframe+' · '+r.asOf,hash:r.contentHash})),
      reportLinks:project.links.filter(r=>r.market===project.market&&r.kind!=='project-conclusion').map(r=>({id:r.linkId,label:r.kind+' · '+r.id,hash:r.hash}))};
  }
  private pinned(project:ResearchProject,id:string){
    const link=project.links.find(row=>row.linkId===id&&row.kind==='evidence'&&row.market===project.market);
    const snap=link?this.evidence(link.id):null;
    if(!link||!snap||snap.market!==project.market||snap.hash!==link.hash||!verifyEvidenceSnapshotHash(snap))return null;
    return snap;
  }
  async resolve(project:ResearchProject,value:unknown):Promise<OfflineWorkpackEntry[]>{
    const selected=['evidence','snapshots','charts','reportLinks'];
    if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!selected.includes(key)))throw Error('离线资料选择无效');
    const selector=value as Record<string,unknown>;
    const snapshots=subset(selector.snapshots??[],4), charts=subset(selector.charts??[],4), evidence=subset(selector.evidence??[],3);
    const reportLinks=subset(selector.reportLinks??[],6), result:OfflineWorkpackEntry[]=[];
    const forChart=new Set(charts), forSnapshot=new Set(snapshots);
    if(reportLinks.length===1)throw Error('报告必须明确选择2–6项本项目引用');
    for(const linkId of evidence){
      const snap=this.pinned(project,linkId);
      if(!snap)throw Error('所选证据的固定版本不可核验');
      const {id,market,instrument,observedAt,fetchedAt,dataStatus,fields,expectedFields}=snap;
      const body={id,market,instrument:instrument??null,observedAt,fetchedAt,dataStatus,source:{id:snap.source.id,name:snap.source.name},fields,expectedFields};
      scrub(body);
      result.push({entryId:'snapshot-'+(result.length+1),kind:'snapshot',label:id,sourceId:'evidence:'+linkId,sourceHash:snap.hash,body});
    }
    let chartIndex=0;
    for(const id of new Set([...snapshots,...charts])){
      const snapshot=this.catalog.getSnapshot(id);
      if(!snapshot||snapshot.market!==project.market)throw Error('所选快照不存在或市场不匹配');
      const first=this.catalog.readWorkflowSnapshot(project.market,id);
      if(!first||first.contentHash!==snapshot.contentHash)throw Error('所选快照固定文件不可核验');
      const replay=await this.catalog.readSnapshotBarsExact(snapshot);
      const last=this.catalog.readWorkflowSnapshot(project.market,id);
      if(replay.dataStatus!=='historical'||last?.verificationHash!==first.verificationHash)throw Error('所选快照读取时发生变化或内容不可用');
      const all=replay.rows;
      if(!all.length)throw Error('所选快照没有可用的已保存 K 线');
      const pick=(count:number)=>all.slice(-count).map(row=>{
        const at=row.timestamp instanceof Date?row.timestamp.getTime():Date.parse(String(row.timestamp));
        const optional=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:null;
        if(!Number.isFinite(at)||typeof row.close!=='number'||!Number.isFinite(row.close))throw Error('所选快照缺少有效时间或收盘价');
        return {time:new Date(at).toISOString(),open:optional(row.open),high:optional(row.high),low:optional(row.low),close:row.close,volume:optional(row.volume)};
      });
      const common={market:snapshot.market,instrument:first.instrument,timeframe:snapshot.timeframe,asOf:snapshot.asOf,
        contentHash:snapshot.contentHash,source:replay.source,currency:replay.currency,adjustment:replay.adjustment,
        coverage:replay.coverage,savedCount:all.length};
      const label=snapshot.instrument+' · '+snapshot.timeframe+' · '+snapshot.asOf;
      if(forSnapshot.has(id)){
        const rows=pick(rowLimit);scrub(rows);
        result.push({entryId:'snapshot-'+(result.filter(e=>e.kind==='snapshot').length+1),kind:'snapshot',label,sourceId:id,sourceHash:first.verificationHash,
          body:{...common,exportedCount:rows.length,rows,omittedCount:all.length-rows.length}});
      }
      if(forChart.has(id)){
        const points=pick(chartLimit).map(({time,close})=>({time,close}));scrub(points);
        result.push({entryId:'chart-'+(++chartIndex),kind:'chart',label,sourceId:id,sourceHash:first.verificationHash,
          body:{...common,exportedCount:points.length,points,omittedCount:all.length-points.length}});
      }
    }
    if(reportLinks.length){
      const ids=new Set(reportLinks);
      if(project.links.filter(row=>ids.has(row.linkId)&&row.market===project.market&&row.kind!=='project-conclusion').length!==ids.size)throw Error('复盘引用不属于所选项目与市场');
      const safe={...project,links:project.links.filter(row=>ids.has(row.linkId)),
        conclusions:project.conclusions.filter(row=>row.references.every(ref=>ids.has(ref.linkId)))};
      const report=buildProjectReport(safe,buildProjectRetrospective(safe,[],reportLinks));
      scrub(report);
      result.push({entryId:'report-1',kind:'report',label:'已保存项目复盘',sourceId:project.id,sourceHash:digest([project.id,project.version]),body:report});
    }
    return result;
  }
  state(entry:OfflineWorkpackManifestEntry,project:ResearchProject){
    if(entry.kind==='report')return entry.sourceId===project.id&&entry.sourceHash===digest([project.id,project.version])?'matches':'changed';
    if(entry.sourceId.startsWith('evidence:')){
      const found=this.pinned(project,entry.sourceId.slice('evidence:'.length));
      return found?(found.hash===entry.sourceHash?'matches':'changed'):'unknown';
    }
    const found=this.catalog.readWorkflowSnapshot(project.market,entry.sourceId);
    return found?(found.verificationHash===entry.sourceHash?'matches':'changed'):'unknown';
  }
}
