import { createHash } from 'node:crypto';
import { renderProjectReport } from './project-retrospective-report';
import { projectWorkflowRun } from './research-workflow-run';
import type { ResearchWorkflowStore } from './research-workflow-store';

type Archive = ReturnType<ResearchWorkflowStore['getReport']>;
const escape = (value: unknown) => String(value ?? '缺失').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export function buildWorkflowReport(archive: Archive) {
  const { published, run, report, stepId } = archive, definition = published.definition;
  const view = projectWorkflowRun(definition, run);
  const reportStep = definition.steps.find(step => step.id === stepId)!;
  const ancestors = new Set(reportStep.dependsOn);
  for (const id of ancestors) for (const parent of definition.steps.find(step => step.id === id)!.dependsOn) ancestors.add(parent);
  const entries = definition.order.map(id => {
    const step = definition.steps.find(step => step.id === id)!, status = view.steps.find(step => step.id === id)!;
    return { ...step, reportDependency: ancestors.has(id), status: status.status, attempts: status.attempts, outputHash: status.outputHash, reason: status.message };
  });
  const evidenceSteps = entries.filter(row => row.reportDependency && 'reference' in row);
  const body = {
    schemaVersion: 1, workflowId: published.id, workflowVersion: published.version, workflowTitle: definition.title,
    definitionHash: definition.contentHash, runId: run.id, runRevision: view.revision, runHash: view.headHash,
    reportStep: stepId, archivedAt: view.lastEventAt, remainingAttempts: view.remainingAttempts,
    evidence: { verifiedOnArchive: evidenceSteps.filter(row => row.status === 'completed').length,
      declared: evidenceSteps.length, recheckedAtExport: false },
    entries, history: run.events, report,
  };
  return { ...body, contentHash: createHash('sha256').update(JSON.stringify(body)).digest('hex') };
}

export function renderWorkflowReport(bundle: ReturnType<typeof buildWorkflowReport>) {
  const statuses = { completed: '已完成', failed: '失败', pending: '待处理' };
  const table = bundle.entries.map(row => `<tr><th scope="row">${escape(row.label)}</th><td>${statuses[row.status]} · ${escape(row.attempts)} 次</td><td>${escape(row.reason)}${'reference' in row ? `<br>固定引用：${escape(row.reference.id)}<br><code>${escape(row.reference.contentHash)}</code>` : ''}</td></tr>`).join('');
  const coverage = `<section aria-label="固定流程"><h2>研究流程：${escape(bundle.workflowTitle)}</h2><p>流程版本 ${bundle.workflowVersion} · 运行版本 ${bundle.runRevision} · 归档 ${escape(bundle.archivedAt)}</p><p>归档时通过证据校验：${bundle.evidence.verifiedOnArchive}/${bundle.evidence.declared} 个报告依赖的证据步骤；本次导出未重新检查来源。剩余尝试 ${bundle.remainingAttempts} 次。</p><table><thead><tr><th>步骤</th><th>状态</th><th>理由与固定证据</th></tr></thead><tbody>${table}</tbody></table><p>定义 Hash：<code>${escape(bundle.definitionHash)}</code><br>运行 Hash：<code>${escape(bundle.runHash)}</code><br>流程报告 Hash：<code>${escape(bundle.contentHash)}</code></p></section>`;
  return renderProjectReport(bundle.report).replace('<body>', () => '<body>' + coverage);
}
