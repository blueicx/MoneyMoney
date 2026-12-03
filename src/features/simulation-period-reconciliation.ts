import {createHash} from 'node:crypto';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import {listSimulationMarkReferences,previewSimulationMarkAttribution} from './simulation-mark-attribution';
import {reviewSimulationJournal} from './simulation-journal-review';
import type {SimulationReplayJournal} from './simulation-replay-journal';
import type {SimulationReservationStore} from './simulation-reservations';

type Journal = ReturnType<SimulationReplayJournal['history']>;
type Account = ReturnType<SimulationReplayJournal['get']>;
type Reservations = ReturnType<SimulationReservationStore['history']>;
type MarkDeps = Parameters<typeof previewSimulationMarkAttribution>[1];
type Profile = ReturnType<MarkDeps['getContext']>['profile'];
type Context = {account:Account;profile:Profile;history:Journal;reservations:Reservations; evidenceStatuses:Record<string,'verified'|'needs_review'>};
type Deps = Pick<MarkDeps,'loadMark'|'corporateActions'> & {
  getContext:(id:string)=>Context;
  getVersion:NonNullable<MarkDeps['getVersion']>;
};
type Ref={instrument:string;id:string;contentHash:string};
type Cut={at:number;refs:Ref[]};

const scale=100000000n, limit=10n**23n-1n, hex=/^[a-f0-9]{64}$/;
const keys=(value:unknown,allowed:string[]):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).every(key=>allowed.includes(key));
function units(value:string|null|undefined){
  if(typeof value!=='string'||!/^[-]?\d{1,15}(?:\.\d{1,8})?$/.test(value))return null;
  const [whole,fraction='']=value.replace(/^-/,'').split('.');
  return (value.startsWith('-')?-1n:1n)*(BigInt(whole)*scale+BigInt(fraction.padEnd(8,'0')));
}
function decimal(value:bigint|null){
  if(value===null||value<-limit||value>limit)return null;
  const n=value<0n?-value:value,fraction=(n%scale).toString().padStart(8,'0').replace(/0+$/,'');
  return (value<0n?'-':'')+String(n/scale)+(fraction?'.'+fraction:'');
}
function diff(previous:string|null|undefined,next:string|null|undefined){
  const a=units(previous),b=units(next);
  return a===null||b===null?null:b-a;
}
function cut(value:unknown):Cut{
  if(!keys(value,['asOf','refs'])||!Array.isArray(value.refs)||value.refs.length>20)throw Error('起止时点各需明确选择保存估值引用');
  const at=parseEvidenceTimestamp(value.asOf);
  if(!Number.isFinite(at))throw Error('起止时间需要明确时区');
  const refs=value.refs.map(row=>{
    if(!keys(row,['instrument','id','contentHash'])||typeof row.instrument!=='string'||!(/^(?:stock:(?:us|nasdaq|nyse):[A-Z0-9.-]{1,20}|crypto:binance:[A-Z0-9]{1,30})$/.test(row.instrument))
      ||typeof row.id!=='string'||!/^snapshot_observed_[A-Za-z0-9_-]{1,128}$/.test(row.id)||typeof row.contentHash!=='string'||!hex.test(row.contentHash))
      throw Error('估值需明确标的、保存快照与内容 Hash');
    return {instrument:row.instrument,id:row.id,contentHash:row.contentHash};
  });
  if(new Set(refs.map(row=>row.instrument)).size!==refs.length||new Set(refs.map(row=>row.id)).size!==refs.length)throw Error('估值引用不能重复');
  return {at,refs};
}

function atRevision(source:Context, revision:number,at:number):ReturnType<MarkDeps['getContext']>{
  const history={...source.history,revision,entries:source.history.entries.slice(0,revision)};
  const active:string[]=[];
  for(const entry of history.entries){
    if(entry.kind==='reversal'){
      if(active.pop()!==entry.targetHash)throw Error('模拟撤销顺序不可核验');
    }else active.push(entry.contentHash);
  }
  const initial={cash:source.profile.account.cash,positions:[],lastEvaluateUntil:null};
  const account={...source.account,...(history.entries.at(-1)?.after||initial),revision};
  if(account.lastEvaluateUntil!==null&&account.lastEvaluateUntil>at)throw Error('账本记录晚于估值时间');
  const review=reviewSimulationJournal({account,history:{...history,activeTargetHash:active.at(-1)??null},
    reservations:{...source.reservations,journalRevision:revision},currency:source.profile.account.currency,evidenceStatuses:source.evidenceStatuses});
  return {account,profile:source.profile,review};
}
function confirmations(source:Context,now:number){
  const created=parseEvidenceTimestamp(source.profile.createdAt);
  let previous=created;
  if(!Number.isFinite(created)||created>now)throw Error('模拟账户创建时间不可核验');
  const times=source.history.entries.map(entry=>{
    const at=parseEvidenceTimestamp(entry.confirmedAt);
    if(!Number.isFinite(at)||at<previous||at>now)throw Error('模拟账本确认顺序不可核验');
    previous=at;return at;
  });
  return {created,times};
}
export function listSimulationPeriodReferences(id:string,from:string,to:string,deps:{
  getContext:Deps['getContext'];list:(account:ReturnType<MarkDeps['getContext']>['account'],cutoff:string)=>ReturnType<typeof listSimulationMarkReferences>;
},now=Date.now()){
  const opening=parseEvidenceTimestamp(from),closing=parseEvidenceTimestamp(to);
  if(!Number.isFinite(opening)||!Number.isFinite(closing)||opening>=closing||closing>now)throw Error('起止时间需要明确时区，且不包含未来');
  const source=deps.getContext(id),{created,times}=confirmations(source,now);
  const at=(cutoff:number)=>{
    const asOf=new Date(cutoff).toISOString();
    if(cutoff<created)return {asOf,positions:[],omitted:0,reason:'此时账户尚未创建'};
    const {account}=atRevision(source,times.filter(time=>time<=cutoff).length,cutoff);
    const refs=deps.list(account,asOf);
    return {asOf,positions:refs.positions,omitted:refs.omitted,reason:null};
  };
  return {accountId:id,revision:source.account.revision,opening:at(opening),closing:at(closing)};
}

/** Uses the account's visible-at-the-time confirmation prefix. A later reversal
 * changes the closing state, but never gets applied retroactively to the opening state. */
export async function previewSimulationPeriodReconciliation(input:unknown,deps:Deps,now=Date.now()){
  if(!keys(input,['accountId','journalRevision','opening','closing'])||typeof input.accountId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(input.accountId)
    ||typeof input.journalRevision!=='number'||!Number.isSafeInteger(input.journalRevision)||input.journalRevision<0)throw Error('组合对账请求无效');
  const accountId=input.accountId,opening=cut(input.opening),closing=cut(input.closing);
  if(opening.at>=closing.at||closing.at>now)throw Error('期初必须早于期末，且不可使用未来时间');
  const source=deps.getContext(accountId),{account,profile,history}=source,currency=profile.account.currency;
  if(account.accountId!==accountId||account.accountHash!==profile.contentHash||history.accountHash!==profile.contentHash||
    account.revision!==input.journalRevision||history.revision!==account.revision||history.entries.length!==history.revision)
    throw Error('模拟账本版本或账户身份已变更');
  const {created,times}=confirmations(source,now);
  const evaluate=async(point:Cut)=>{
    const asOf=new Date(point.at).toISOString();
    if(point.at<created)return {asOf,revision:null,references:point.refs,attribution:null,reason:'此时账户尚未创建，不能回填期初或期末净值'};
    const revision=times.filter(at=>at<=point.at).length;
    const context=atRevision(source,revision,point.at);
    const attribution=await previewSimulationMarkAttribution({accountId,asOf,refs:point.refs,journalRevision:revision},
      {getContext:()=>context,loadMark:deps.loadMark,corporateActions:deps.corporateActions},now);
    return {asOf,revision,references:point.refs,attribution,reason:attribution.totals.equity===null?'在保存证据中尚无完整估值':null};
  };
  const start=await evaluate(opening),end=await evaluate(closing);
  const current=deps.getVersion(accountId);
  if(current.accountHash!==account.accountHash||current.revision!==account.revision)throw Error('模拟账户版本已变化，请重新预览');
  // This journal only supports simulated fills and their reversals after creation.
  const netExternalFlow=start.revision!==null&&end.revision!==null?'0':null;
  const change=netExternalFlow!==null?diff(start.attribution?.totals.equity,end.attribution?.totals.equity):null;
  const price=diff(start.attribution?.totals.priceContribution,end.attribution?.totals.priceContribution);
  const fees=diff(start.attribution?.totals.feeContribution,end.attribution?.totals.feeContribution);
  const unexplained=change===null||price===null||fees===null?null:change-price-fees;
  const reasons=[start.reason,end.reason].filter((value):value is string=>!!value);
  reasons.push('模拟回放账本不登记股息或拆股过账。仅列出已核验公司行动证据，未对账的股息、份额及经济收益保持未知。');
  const result={schemaVersion:1,accountId,currency,accountHash:account.accountHash,journalRevision:account.revision,
    opening:start,closing:end,coverage:change!==null&&price!==null&&fees!==null?'ledger_reconciled':'partial',
    totals:{openingEquity:start.attribution?.totals.equity??null,closingEquity:end.attribution?.totals.equity??null,
      netExternalFlow,netCashAndMarkChange:decimal(change),priceContribution:decimal(price),feeContribution:decimal(fees),
      dividends:null,corporateActionAdjustment:null,unexplained:decimal(unexplained)},
    reasons,executionEnabled:false,orderChanges:0};
  return {...result,contentHash:createHash('sha256').update(JSON.stringify(result)).digest('hex')};
}

type Report=Awaited<ReturnType<typeof previewSimulationPeriodReconciliation>>;
const escaped=(value:unknown)=>String(value??'未知').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!));
export function renderSimulationPeriodReconciliation(report:Report){
  const totals:Record<keyof Report['totals'],string>={openingEquity:'期初净值',closingEquity:'期末净值',netExternalFlow:'账本内净外部资金流',
    netCashAndMarkChange:'净值变动扣除外部资金流',priceContribution:'价格贡献',feeContribution:'已记费用贡献',dividends:'股息',
    corporateActionAdjustment:'公司行动调整',unexplained:'账本未解释差额'};
  const endpoints=([['期初',report.opening],['期末',report.closing]] as const).map(([label,point])=>
    `<section><h2>${label} · ${escaped(point.asOf)}</h2>${point.reason?`<p>${escaped(point.reason)}</p>`:''}
    ${point.attribution?`<p>已估值小计 ${escaped(point.attribution.totals.pricedSubtotal)} · 现金 ${escaped(point.attribution.totals.cash)}</p>`:''}
    ${point.references.length?`<h3>所选固定引用</h3><ul>${point.references.map(ref=>`<li>${escaped(ref.instrument)} · ${escaped(ref.id)} · ${escaped(ref.contentHash)}</li>`).join('')}</ul>`:''}
    <ul>${(point.attribution?.positions||[]).map(row=>
      `<li>${escaped(row.instrument)} · 数量 ${escaped(row.quantity)} · 估值 ${escaped(row.markValue)}
      ${row.mark?`<br>估值来源 ${escaped(row.mark.source)} · 价格时点 ${escaped(row.mark.priceAt)}`:''}
      ${row.reason?`<br>${escaped(row.reason)}`:''}
      ${row.corporateActions.map(action=>`<br>${escaped(action.action.kind)} · ${escaped(action.action.effectiveAt)} · ${escaped(action.contentHash)}`).join('')}</li>`).join('')}</ul></section>`).join('');
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模拟组合期间对账</title><style>body{font:16px/1.55 system-ui;max-width:56rem;padding:1rem;margin:auto;color:#15202b;overflow-wrap:anywhere}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #999;padding:.4rem}li{margin-block:.4rem}@media print{@page{margin:13mm}body{font-size:14px;line-height:1.45}h1,h2,h3{break-after:avoid}tr,li{break-inside:avoid}}</style><h1>模拟组合期间对账</h1><p>${escaped(report.accountId)} · ${escaped(report.currency)} · 账本 v${report.journalRevision}</p><p>内容 Hash：${escaped(report.contentHash)}</p><ul>${report.reasons.map(reason=>`<li>${escaped(reason)}</li>`).join('')}</ul><table><tbody>${Object.entries(report.totals).map(([key,value])=>`<tr><th scope="row">${totals[key as keyof Report['totals']]}</th><td>${escaped(value)}</td></tr>`).join('')}</tbody></table>${endpoints}</html>`;
}
