import { createHash } from 'node:crypto';
import { MARKET_IDS, type MarketId } from './research-contracts';
import type { WorkspaceSearchDocument } from './workspace-search';

export const REPORT_SEARCH_BYTES = 512 * 1024;
const TEXT_LIMIT = 20_000;
const sha = /^[a-f0-9]{64}$/;
const record = (value:unknown):value is Record<string,unknown> => !!value && typeof value==='object'&&!Array.isArray(value);

type Scope={id:string;projectId:string;market:MarketId;generatedAt:string};
/** The input bytes come from an archive already checked against its original audit. */
function verifiedReport(bytes:Buffer,scope:Scope) {
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>REPORT_SEARCH_BYTES)throw Error('报告正文超过索引范围');
  const decoded:unknown=JSON.parse(bytes.toString('utf8'));
  if(!record(decoded))throw Error('保存报告文档格式无效');
  const {contentHash,...body}=decoded,project=body.project,review=body.retrospective;
  if(typeof contentHash!=='string'||!sha.test(contentHash)||createHash('sha256').update(JSON.stringify(body)).digest('hex')!==contentHash||
    body.schemaVersion!==1||!record(project)||!record(review))throw Error('保存报告内容 Hash 无法核验');
  if(!MARKET_IDS.includes(scope.market)||project.id!==scope.projectId||project.market!==scope.market||
    review.projectId!==project.id||review.market!==project.market||review.projectVersion!==project.version||
    !Number.isFinite(Date.parse(scope.generatedAt))||typeof project.title!=='string'||!project.title.trim())throw Error('保存报告身份与索引不匹配');
  return {body,project,review,title:project.title};
}
export function scheduledReportSearchDocument(bytes:Buffer,scope:Scope):WorkspaceSearchDocument {
  const {body,project,review,title:projectTitle}=verifiedReport(bytes,scope);
  const fields=[project.title,project.question,project.hypothesis,project.counterEvidence,project.acceptance,
    ...(Array.isArray(body.conclusions)?body.conclusions.filter(record).map(row=>row.text):[]),
    ...(Array.isArray(body.openReviews)?body.openReviews.filter(record).map(row=>row.reason):[]),
    ...(Array.isArray(review.columns)?review.columns.filter(record).map(row=>JSON.stringify(row)):[]),
  ];
  const title=projectTitle.trim().slice(0,200)+' · 本地复盘报告';
  const text=fields.filter((value):value is string=>typeof value==='string'&&!!value.trim()).join('\n').slice(0,TEXT_LIMIT);
  return {id:scope.id,type:'report',market:scope.market,title,text,updatedAt:scope.generatedAt,projectId:scope.projectId,ownerAdmin:true};
}
export function scheduledReportVersionPins(bytes:Buffer,scope:Scope) {
  const {project,review}=verifiedReport(bytes,scope),columns=review.columns;
  if(typeof project.version!=='number'||!Number.isSafeInteger(project.version)||project.version<1||
    !Array.isArray(columns)||columns.length<2||columns.length>6||
    columns.some(row=>!record(row)||typeof row.linkId!=='string'||typeof row.pinnedHash!=='string'||!sha.test(row.pinnedHash)))
    throw Error('报告的固定版本引用不可核验');
  return {id:scope.id,projectVersion:project.version,linkIds:columns.map(row=>row.linkId as string)};
}
