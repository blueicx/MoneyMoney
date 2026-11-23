import { createHash } from 'node:crypto';
import type { MarketId } from './research-contracts';
import type { ResearchWorkflowDefinition, ResearchWorkflowStep, WorkflowEvidencePin } from './research-workflow-definition';
import type { WorkflowStepOutcome } from './research-workflow-run';

type EvidenceStep = Exclude<ResearchWorkflowStep, { kind: 'manual-review' | 'report' }>;
export type WorkflowEvidenceKind = EvidenceStep['kind'];
export interface WorkflowEvidence {
  id: string;
  market: MarketId;
  kind: WorkflowEvidenceKind;
  contentHash: string;
  instruments: string[];
  verificationHash?: string;
  snapshotHashes?: string[];
  snapshotRefs?: WorkflowEvidencePin[];
}
interface Provider {
  read: (market: MarketId, kind: WorkflowEvidenceKind, id: string) => WorkflowEvidence | null;
  report: (market: MarketId, projectId: string, linkIds: string[]) => { projectId: string; market: MarketId; contentHash: string } | null;
}
export interface CompletedStep { step: ResearchWorkflowStep; outputHash: string }
const isHash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const sorted = (list: string[]) => [...new Set(list)].sort();
const references = (list: WorkflowEvidencePin[]) => sorted(list.map(ref => JSON.stringify([ref.id, ref.contentHash])));
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const failure = (message: string): WorkflowStepOutcome => ({ status: 'failed', message });

/** A saved result is only eligible after the corresponding record and its available lineage were checked. */
export function createWorkflowEvidenceResolver(provider: Provider) {
  function lookup(market: MarketId, kind: WorkflowEvidenceKind, id: string): WorkflowEvidence | null {
    try {
      const row = provider.read(market, kind, id);
      if (!row || row.market !== market || row.kind !== kind || row.id !== id || !isHash(row.contentHash) ||
          !Array.isArray(row.instruments) || !row.instruments.length || row.instruments.length > 200 ||
          row.instruments.some(value => typeof value !== 'string' || !value.trim() || value.length > 200) ||
          (kind === 'snapshot' && !isHash(row.verificationHash)) ||
          (row.verificationHash !== undefined && !isHash(row.verificationHash)) ||
          (kind === 'stress' && (!Array.isArray(row.snapshotRefs) || row.snapshotRefs.length < 1 || row.snapshotRefs.length > 20 ||
            row.snapshotRefs.some(ref => !ref || typeof ref.id !== 'string' || !ref.id || ref.id.length > 200 || !isHash(ref.contentHash)))) ||
          ((kind === 'backtest' || kind === 'stress') &&
            (!Array.isArray(row.snapshotHashes) || !row.snapshotHashes.length || row.snapshotHashes.length > 20 || !row.snapshotHashes.every(isHash)))) return null;
      return { id, market, kind, contentHash: row.contentHash, instruments: sorted(row.instruments),
        ...(row.verificationHash ? { verificationHash: row.verificationHash } : {}),
        ...(row.snapshotHashes ? { snapshotHashes: sorted(row.snapshotHashes) } : {}),
        ...(row.snapshotRefs ? { snapshotRefs: [...new Set(references(row.snapshotRefs))].map(pair => {
          const [id, contentHash] = JSON.parse(pair) as [string, string];return { id, contentHash };
        }) } : {}) };
    } catch { return null; }
  }
  function check(definition: ResearchWorkflowDefinition, dependencies: CompletedStep[], read: typeof lookup) {
    const rows: WorkflowEvidence[] = [];
    for (const { step, outputHash } of dependencies) {
      if (step.kind === 'manual-review' || step.kind === 'report') continue;
      const row = read(definition.market, step.kind, step.reference.id);
      if (!row || row.contentHash !== step.reference.contentHash || hash(row) !== outputHash) {
        return { error: '上游保存证据缺失或版本已变化：' + step.label, rows };
      }
      rows.push(row);
    }
    return { error: null, rows };
  }
  function resolve(definition: ResearchWorkflowDefinition, step: Exclude<ResearchWorkflowStep, { kind: 'manual-review' }>, dependencies: CompletedStep[]): WorkflowStepOutcome {
    const cache = new Map<string, WorkflowEvidence | null>();
    const read: typeof lookup = (market, kind, id) => {
      const key = JSON.stringify([market, kind, id]);
      if (!cache.has(key)) cache.set(key, lookup(market, kind, id));
      return cache.get(key) ?? null;
    };
    const { error, rows } = check(definition, dependencies, read);
    if (error) return failure(error);
    if (step.kind === 'report') {
      if (!dependencies.some(({ step }) => step.kind === 'manual-review')) return failure('报告缺少已完成的人工复查');
      try {
        const report = provider.report(definition.market, definition.projectId, step.linkIds);
        if (report?.market === definition.market && report.projectId === definition.projectId && isHash(report.contentHash)) {
          return { status: 'completed', outputHash: report.contentHash, message: '当前报告与所选项目引用已固定' };
        }
      } catch { /* Known unavailability is not a completed report. */ }
      return failure('报告或选择的固定项目引用不可核验');
    }
    const row = read(definition.market, step.kind, step.reference.id);
    if (!row || row.contentHash !== step.reference.contentHash) return failure('保存证据缺失、范围不符或版本已变化');
    if (step.kind === 'snapshot' && rows.some(parent => parent.kind === 'screen' && row.instruments.some(id => !parent.instruments.includes(id)))) {
      return failure('快照标的不在已保存的筛选结果中');
    }
    if (step.kind === 'backtest' || step.kind === 'stress') {
      const snapshots = rows.filter(parent => parent.kind === 'snapshot');
      if (!snapshots.length || JSON.stringify(row.snapshotHashes) !== JSON.stringify(sorted(snapshots.map(parent => parent.contentHash))) ||
          JSON.stringify(row.instruments) !== JSON.stringify(sorted(snapshots.flatMap(parent => parent.instruments)))) {
        return failure('保存结果的固定快照 Hash 或标的与前序快照不一致');
      }
      if (step.kind === 'stress' && JSON.stringify(references(row.snapshotRefs!)) !== JSON.stringify(references(snapshots))) {
        return failure('保存压力结果的快照身份与前序快照不一致');
      }
    }
    return { status: 'completed', outputHash: hash(row), message: '保存证据已核验；未触发新的研究计算或采集' };
  }
  return { lookup, resolve, dependencyFailure: (definition: ResearchWorkflowDefinition, dependencies: CompletedStep[]) => check(definition, dependencies, lookup).error };
}
