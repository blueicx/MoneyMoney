import {createHash} from 'node:crypto';
import type {ResearchProject} from './research-projects';
import {compareResearchSummaries,preserveResearchSummary} from './research-summary';

const fields=['title','question','hypothesis','counterEvidence','acceptance','templateRef'] as const;
const fieldLabels={title:'标题',question:'研究问题',hypothesis:'假设',counterEvidence:'反证',acceptance:'验收条件',templateRef:'模板'};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function linkProjection(ref:ResearchProject['links'][number]){
  const summary=preserveResearchSummary(ref.summary);
  if(summary?.modelResult&&typeof summary.modelResult==='object'&&!Array.isArray(summary.modelResult)){
    const {equityCurve:_largeCurve,...metrics}=summary.modelResult as Record<string,unknown>;summary.modelResult=metrics;
  }
  return {linkId:ref.linkId,kind:ref.kind,id:ref.id,conclusionId:ref.conclusionId??null,hash:ref.hash,market:ref.market,
    instrument:ref.instrument??null,at:ref.updatedAt,status:ref.status??null,progress:ref.progress??null,
    summary:summary&&JSON.stringify(summary).length<=8000?summary:null};
}
export function freezeResearchProjectVersion(project:ResearchProject){
  const metadata=Object.fromEntries(fields.map(key=>[key,project[key]??null])) as Record<(typeof fields)[number],string|null>;
  const body={schemaVersion:1,projectId:project.id,market:project.market,version:project.version,at:project.updatedAt,metadata,
    links:project.links.map(linkProjection),
    conclusions:project.conclusions.map(row=>({id:row.id,text:row.text,at:row.at,
      references:row.references.map(ref=>({linkId:ref.linkId,hash:ref.hash}))})),
    reviews:project.reviews.map(row=>({id:row.id,linkId:row.linkId,conclusionId:row.conclusionId,status:row.status}))};
  return {...body,contentHash:digest(body)};
}
export type ProjectVersionEvidence=ReturnType<typeof freezeResearchProjectVersion>;
export function verifyProjectVersionEvidence(saved:ProjectVersionEvidence,project:Pick<ResearchProject,'id'|'market'>,version:number){
  if(!saved||saved.schemaVersion!==1||saved.projectId!==project.id||saved.market!==project.market||saved.version!==version
    ||!Array.isArray(saved.links)||!Array.isArray(saved.conclusions)||!Array.isArray(saved.reviews)||!saved.metadata)return false;
  const {contentHash,...body}=saved;
  return digest(body)===contentHash;
}
type Choice={version:number;evidence:ProjectVersionEvidence|null;at:string|null};
type Extra={
  theses:Array<{id:string;version:number;statement:string;linkIds:string[]}>|null;
  reports:Array<{id:string;projectVersion:number;linkIds:string[]}>|null;
  reportsPartial?:boolean;
};

/** Reading a known version number never backfills that version's missing content. */
export function compareResearchProjectVersions(project:ResearchProject,before:Choice,after:Choice,downstream:Extra){
  if(!Number.isSafeInteger(before.version)||!Number.isSafeInteger(after.version)||before.version<1||before.version>=after.version||after.version>project.version)
    throw Error('比较需要同一项目中的两个不同版本');
  const a=before.evidence,b=after.evidence,comparable=!!a&&!!b;
  const metadata=fields.map(field=>{
    const left=a?.metadata[field]??null,right=b?.metadata[field]??null;
    return {field,before:left,after:right,status:!comparable?'not_comparable':left===right?'unchanged':'changed'};
  });
  const leftLinks=new Map((a?.links??[]).map(row=>[row.linkId,row])),rightLinks=new Map((b?.links??[]).map(row=>[row.linkId,row]));
  const touched=new Map<string,Set<string>>();
  const referenceRows=[...new Set([...leftLinks.keys(),...rightLinks.keys()])].map(linkId=>{
    const left=leftLinks.get(linkId),right=rightLinks.get(linkId);
    const status=!comparable?'not_comparable':!left?'added':!right?'removed':digest(left)===digest(right)?'unchanged':'changed';
    // A new revision explicitly pinned to the same underlying record can
    // identify which old links now have newer alternatives without replacing them.
    const updated=right&&!left?[...leftLinks.values()].filter(row=>row.kind===right.kind&&row.id===right.id&&row.market===right.market&&row.conclusionId===right.conclusionId&&row.hash!==right.hash):[];
    if(comparable)for(const row of [...(left&&status==='changed'||left&&status==='removed'?[left]:[]),...updated]){
      const hashes=touched.get(row.linkId)||new Set<string>();hashes.add(row.hash);touched.set(row.linkId,hashes);
    }
    return {linkId,status,before:left??null,after:right??null,olderFixedLinks:updated.map(row=>row.linkId),
      fields:compareResearchSummaries(left?.summary??null,right?.summary??null),
      alternateVersions:updated.map(row=>({linkId:row.linkId,hash:row.hash,
        fields:compareResearchSummaries(row.summary,right?.summary??null),
        summaryStatus:row.summary&&right?.summary?'comparable':'not_comparable'})),
      summaryStatus:left?.summary&&right?.summary?'comparable':'not_comparable'};
  });
  const conclusions=project.conclusions.filter(row=>row.references.some(ref=>touched.get(ref.linkId)?.has(ref.hash)))
    .map(row=>({id:row.id,text:row.text,at:row.at,references:row.references.map(ref=>({id:ref.id,linkId:ref.linkId,hash:ref.hash}))}));
  const changed=[...touched.keys()];
  const known=<T extends {linkIds:string[]}>(rows:T[]|null)=>comparable&&rows?rows.filter(row=>row.linkIds.some(id=>touched.has(id))):null;
  const body={schemaVersion:1,projectId:project.id,market:project.market,projectVersion:project.version,
    before,after,metadata,referenceRows,comparisonStatus:comparable?'comparable':'version_only',
    impact:{conclusions:comparable?conclusions:null,theses:known(downstream.theses),reports:known(downstream.reports),
      ...(downstream.reportsPartial?{reportsPartial:true}:{}),
      savedBacktestRefs:comparable?referenceRows.filter(row=>row.status!=='unchanged'&&(row.before?.kind==='experiment'||row.after?.kind==='experiment')).map(row=>row.linkId):null,
      openProjectReviewIds:comparable?project.reviews.filter(row=>row.status==='open'&&changed.includes(row.linkId)).map(row=>row.id):null},
    reason:'旧版本缺少冻结正文时仅比较版本编号。影响仅沿明确引用；原结论及固定引用保持不变。'};
  return {...body,contentHash:digest(body)};
}
const esc=(value:unknown)=>String(value??'不可比较').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
const printable=(value:unknown)=>typeof value==='object'&&value!==null?JSON.stringify(value):value;
export function renderResearchProjectVersionComparison(report:ReturnType<typeof compareResearchProjectVersions>){
  const history=([report.before,report.after] as const).map(item=>{
    const doc=item.evidence;
    return `<section><h2>v${item.version} · ${esc(item.at)}</h2>${doc?`<h3>固定引用</h3><ul>${doc.links.map(row=>`<li>${esc(row.kind)} · ${esc(row.id)} · ${esc(row.hash)}</li>`).join('')}</ul>
      ${doc.conclusions.length?`<h3>原结论</h3><ul>${doc.conclusions.map(row=>`<li>${esc(row.text)}<br>${row.references.map(ref=>esc(ref.linkId)+' · '+esc(ref.hash)).join('<br>')}</li>`).join('')}</ul>`:'<p>这个版本没有保存结论。</p>'}`:'<p>只有版本记录，没有旧正文。</p>'}</section>`;
  }).join('');
  const changes=report.referenceRows.filter(row=>row.status!=='unchanged').map(row=>
    `<li>${esc(row.before?.id??row.after?.id)} · ${esc(({added:'新增',removed:'移除',changed:'变化',not_comparable:'不可比较'} as Record<string,string>)[row.status])}${row.summaryStatus==='not_comparable'?' · 参数／样本／结果不可比较':''}
    <ul>${[...row.fields,...row.alternateVersions.flatMap(v=>v.fields)].map(field=>`<li>${esc(field.field)}：${esc(printable(field.before))} → ${esc(printable(field.after))}</li>`).join('')}</ul></li>`).join('');
  const {impact}=report;
  const impactRows=[
   ...(impact.conclusions??[]).map(row=>'原结论 · '+row.text),
   ...(impact.theses??[]).map(row=>'论点 v'+row.version+' · '+row.statement),
   ...(impact.savedBacktestRefs??[]).map(id=>'回测固定引用 · '+id),
   ...(impact.reports??[]).map(row=>'定时报告 '+row.id+' · 项目 v'+row.projectVersion),
   ...(impact.openProjectReviewIds??[]).map(id=>'待复查记录 · '+id),
  ];
  const metadataValue=(choice:Choice,value:string|null)=>esc(choice.evidence?value??'未保存':'不可比较');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>研究项目版本对照</title>
  <style>body{font:16px/1.55 system-ui;color:#15202b;margin:auto;padding:1rem;max-width:56rem;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}th,td{text-align:left;border-bottom:1px solid #999;padding:.4rem}li{margin:.35rem 0}@media print{@page{margin:13mm}h1,h2,h3{break-after:avoid}tr{break-inside:avoid}}</style>
  <h1>研究项目版本对照</h1><p>${esc(report.projectId)} · v${report.before.version} → v${report.after.version}</p><p>内容 Hash：${esc(report.contentHash)}</p>
  <p>${esc(report.reason)}</p><table><thead><tr><th>字段</th><th>原版本</th><th>所选版本</th></tr></thead><tbody>${report.metadata.map(row=>`<tr><th scope="row">${esc(fieldLabels[row.field])}</th><td>${metadataValue(report.before,row.before)}</td><td>${metadataValue(report.after,row.after)}</td></tr>`).join('')}</tbody></table><h2>引用版本变化</h2><ul>${changes}</ul>${history}
  <h2>明确引用影响</h2><p>结论 ${esc(impact.conclusions?.length)} · 论点 ${esc(impact.theses?.length)} · 报告 ${esc(impact.reports?.length)}${impact.reportsPartial?'（部分覆盖）':''}</p>
  <ul>${impactRows.map(row=>`<li>${esc(row)}</li>`).join('')}</ul></html>`;
}
