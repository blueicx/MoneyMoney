import { runnerSnapshotHash } from './runner-execution-evidence';

/** Only summarize a sample after its caller has verified the saved content hash. */
export function summarizeComparisonEvidence(round: {id:string;groupId:string;market:string;instrument:string}, sample: any, issue?:'missing'|'unverified') {
  const unknown = (reason='阶段证据未记录') => ({status:'unknown', reason});
  const unavailable = (reason='快照证据不可核验') => ({snapshot:unknown(reason),quote:unknown(),model:unknown(),risk:unknown(),orders:unknown()});
  if (!sample && issue === 'missing') return unavailable('尚未找到该轮已保存的共同快照');
  if (!sample || sample.id !== round.id || sample.groupId !== round.groupId || !/^[a-f0-9]{64}$/i.test(String(sample.hash || ''))
    || !Array.isArray(sample.snapshots) || sample.snapshots.length !== 1
    || sample.snapshots[0]?.market !== round.market || sample.snapshots[0]?.instrument !== round.instrument) return unavailable();
  const snapshot = sample.snapshots[0];
  try { if (!/^[a-f0-9]{64}$/.test(String(snapshot.snapshotHash || '')) || runnerSnapshotHash(snapshot) !== snapshot.snapshotHash) return unavailable(); }
  catch { return unavailable(); }
  const results = Array.isArray(sample.results) ? sample.results : [];
  const records = results.filter((row:any) => row && row.market === round.market && row.instrument === round.instrument && row.snapshotHash === snapshot.snapshotHash);
  const omitted = results.length - records.length;
  const coverage = omitted ? `；${omitted} 条决策缺少可核验快照关联，未纳入` : '';
  const checks = records.flatMap((row:any) => Array.isArray(row.riskChecks) ? row.riskChecks.filter((check:any) => check && typeof check.name === 'string' && typeof check.passed === 'boolean') : []);
  const quote = checks.filter((check:any) => check.name === 'quote-freshness');
  const model = records.map((row:any) => row.modelCallStatus).filter((status:any) => ['success','failed','skipped'].includes(status));
  const orderCount = records.filter((row:any) => typeof row.orderId === 'string' && row.orderId.length > 0).length;
  const checked = (items:any[]) => items.length ? {status:items.some(item => !item.passed) ? 'failed' : 'recorded',reason:`已记录 ${items.length} 项检查${items.filter(item=>!item.passed).slice(0,2).map(item=>`；${item.name}：${String(item.reason || '原因未记录').slice(0,200)}`).join('')}${coverage}`} : unknown(`阶段证据未记录${coverage}`);
  const modelCount = (name:string) => model.filter((status:string) => status === name).length;
  return {
    snapshot:{status:'recorded',reason:'共同快照已保存并通过 Hash 校验',hash:sample.hash},
    quote:checked(quote),
    model:model.length ? {status:model.includes('failed') ? 'failed' : 'recorded',reason:`成功 ${modelCount('success')} · 失败 ${modelCount('failed')} · 跳过 ${modelCount('skipped')} · 未记录 ${records.length-model.length}${coverage}`} : unknown(`阶段证据未记录${coverage}`),
    risk:checked(checks),
    orders:records.length ? {status:'recorded',count:orderCount,reason:`已记录的订单引用数；不代表成交，需查看账本证据${coverage}`} : unknown(`阶段证据未记录${coverage}`),
  };
}
