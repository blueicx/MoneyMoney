import type { DataLakeCatalog } from '../storage/data-lake';
import type { PortfolioImportLedgerStore } from './portfolio-import-ledger';
import type { BalanceObservations } from './portfolio-balance-observations';
import { latestRebalanceRows } from './portfolio-rebalancing';
import { previewPortfolioOptimizer } from './portfolio-optimizer';
import { loadOptimizerHistory } from './portfolio-optimizer-history';

type Input = Parameters<typeof previewPortfolioOptimizer>[2];
type Catalog = Pick<DataLakeCatalog,'resolveInstrument'|'listSnapshots'|'readSnapshotBarsExact'>;

export function createPortfolioOptimizerService(imports:PortfolioImportLedgerStore,balances:BalanceObservations,catalog:Catalog,loadHistory=loadOptimizerHistory) {
 return async (input:Input) => {
  const first=previewPortfolioOptimizer(imports,balances,input),version=imports.current(input.accountSource,input.accountId).version;
  if(!version)throw Error('账户版本已变化，请重新预览');
  if(first.timingStatus==='unknown')return previewPortfolioOptimizer(imports,balances,input,{covariance:{dataStatus:'unavailable',instruments:[],currency:input.currency,samples:0,covariance:[],reason:'持仓历史的原始日期、时间或时区证据缺失，不能确定观察顺序和历史截点'}});
  const balance=balances.list(input.accountSource,input.accountId).records.find(record=>record.id===input.balanceId);
  if(!balance)throw Error('余额观察已变化，请重新预览');
  const rows=latestRebalanceRows(version.rows,input.accountSource,input.accountId,input.market,input.currency);
  const cutoff=Math.min(Date.now(),Date.parse(balance.preview.observedAt),...rows.map(row=>Date.parse(row.asOf)));
  if(!Number.isFinite(cutoff))throw Error('持仓或余额观察时间不可核验');
  const history=await loadHistory(catalog,{market:input.market,instruments:rows.map(row=>row.instrument),currency:input.currency,cutoff:new Date(cutoff).toISOString()});
  const result=previewPortfolioOptimizer(imports,balances,input,{covariance:history});
  if(result.account.id!==first.account.id||result.account.contentHash!==first.account.contentHash||result.balance.id!==first.balance.id||result.balance.contentHash!==first.balance.contentHash||JSON.stringify(result.holdingEvidence)!==JSON.stringify(first.holdingEvidence)||JSON.stringify(result.timeEvidenceCoverage)!==JSON.stringify(first.timeEvidenceCoverage)||JSON.stringify(result.unverifiedTimeEvidence)!==JSON.stringify(first.unverifiedTimeEvidence))throw Error('账户、余额或时间证据已变化，请重新预览');
  return result;
 };
}
