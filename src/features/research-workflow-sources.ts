import type { DataLakeCatalog } from '../storage/data-lake';
import type { ResearchProjectStore } from './research-projects';
import type { TimeSeriesConditionStore } from './time-series-conditions';
import type { createStressScenarioStore } from './saved-stress-scenarios';
import type { MarketId } from './research-contracts';
import { describeSavedStrategyResearch } from './strategy-research-drift';
import { createWorkflowEvidenceResolver, type WorkflowEvidenceKind, type WorkflowEvidence } from './research-workflow-evidence';

export function createSavedWorkflowSources(deps: {
  catalog: Pick<DataLakeCatalog, 'readWorkflowSnapshot' | 'resolveInstrument'>;
  projects: Pick<ResearchProjectStore, 'read' | 'report'>;
  screening: Pick<TimeSeriesConditionStore, 'reference'>;
  stress: Pick<ReturnType<typeof createStressScenarioStore>, 'read'>;
  experiment: (id: string) => unknown;
}) {
  function checkedProjectReport(market: MarketId, projectId: string, linkIds: string[]) {
    if (deps.projects.read(projectId).market !== market) return null;
    const report = deps.projects.report(projectId, linkIds);
    if (report.project.id !== projectId || report.project.market !== market ||
        report.retrospective.columns.length !== linkIds.length ||
        report.retrospective.columns.some(col => !linkIds.includes(col.linkId) || !col.currentHash || col.currentHash !== col.pinnedHash || col.dataStatus === 'unavailable')) return null;
    return report;
  }
  const canonical = (market: MarketId, instrument: string) => deps.catalog.resolveInstrument(market, instrument)?.id;
  const evidence = createWorkflowEvidenceResolver({
    read(market: MarketId, kind: WorkflowEvidenceKind, id: string): WorkflowEvidence | null {
      if (kind === 'screen') {
        if (!/^tshit_[a-f0-9]{64}$/.test(id)) return null;
        const saved = deps.screening.reference(id);
        if (!saved || saved.market !== market) return null;
        const instrument = canonical(market, saved.instrument);
        return instrument ? { id, kind, market, contentHash: saved.hash, instruments: [instrument] } : null;
      }
      if (kind === 'snapshot') {
        const row = deps.catalog.readWorkflowSnapshot(market, id);
        return row ? { id: row.id, kind, market, instruments: [row.instrument], contentHash: row.contentHash, verificationHash: row.verificationHash } : null;
      }
      if (kind === 'backtest') {
        const saved = describeSavedStrategyResearch(deps.experiment(id), market);
        if (saved.id !== id || saved.market !== market || !saved.snapshotHash) return null;
        const instrument = canonical(market, saved.instrument);
        return instrument ? { id, kind, market, contentHash: saved.hash, instruments: [instrument], snapshotHashes: [saved.snapshotHash] } : null;
      }
      const saved = deps.stress.read(id);
      if (!saved || saved.id !== id || !['options', 'portfolio'].includes(saved.kind)) return null;
      const option = saved.kind === 'options';
      if ((option && market !== 'options') || (!option && (saved.partial !== false || saved.coverage?.supported !== saved.coverage?.total))) return null;
      const refs = option ? saved.snapshotRefs : saved.sourceSnapshotRefs;
      const identities: unknown = option ? refs?.map((row: { instrument?: string }) => row.instrument) : saved.contextList;
      if (!Array.isArray(identities) || !identities.length || identities.length > 20 || !Array.isArray(refs) || !refs.length || refs.length > 20) return null;
      const prefix = { stocks: 'stock:', options: 'option:', crypto: 'crypto:', prediction: 'prediction:' }[market];
      if (identities.some(value => typeof value !== 'string' || !value.startsWith(prefix) || canonical(market, value) !== value)) return null;
      return { id, kind, market, contentHash: saved.contentHash, instruments: identities,
        snapshotHashes: refs.map(row => row.contentHash), snapshotRefs: refs.map(row => ({ id: row.id, contentHash: row.contentHash })) };
    },
    report(market, projectId, linkIds) {
      const report = checkedProjectReport(market, projectId, linkIds);
      return report ? { projectId, market, contentHash: report.contentHash } : null;
    },
  });
  return { ...evidence, checkedProjectReport, projectMarket: (id: string) => {
    try { return deps.projects.read(id).market; } catch { return null; }
  } };
}
