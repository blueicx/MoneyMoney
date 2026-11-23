import express from 'express';
import { MARKET_IDS, type MarketId } from '../features/research-contracts';
import type { WorkflowEvidence, WorkflowEvidenceKind } from '../features/research-workflow-evidence';
import type { ResearchWorkflowStore } from '../features/research-workflow-store';
import { buildWorkflowReport, renderWorkflowReport } from '../features/research-workflow-report';
import type { AuthPayload } from './auth';

const evidenceKinds = ['screen', 'snapshot', 'backtest', 'stress'] as const;
type Store = Pick<ResearchWorkflowStore, 'list' | 'getRun' | 'getReport' | 'preview' | 'confirm'>;
type OwnerRequest = express.Request & { user?: AuthPayload };
const checkedMarket = (value: unknown): MarketId => {
  if (typeof value !== 'string' || !MARKET_IDS.includes(value as MarketId)) throw Error('请选择一个研究市场');
  return value as MarketId;
};
const invalidFields = (obj: unknown, allowed: string[]) => !obj || typeof obj !== 'object' || Array.isArray(obj) ||
  Object.keys(obj).some(key => !allowed.includes(key));
const checkedQuery = (req: express.Request, allowed: string[]) => {
  if (invalidFields(req.query, allowed)) throw Error('查询范围无效');
  return checkedMarket(req.query.market);
};
const failure = (res: express.Response, error: unknown) => {
  const reason = error instanceof Error ? error.message : '研究流程请求失败';
  return res.status(/版本已变化|幂等/.test(reason) ? 409 : /不存在/.test(reason) ? 404 : 400).json({ success: false, reason });
};
export function createResearchWorkflowRouter(deps: {
  adminOnly: (req: express.Request, res: express.Response) => boolean;
  csrfValid: (req: express.Request) => boolean;
  store: Store;
  evidence: (market: MarketId, kind: WorkflowEvidenceKind, id: string) => WorkflowEvidence | null;
}) {
  const router = express.Router();
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (deps.adminOnly(req, res)) next();
  });
  router.get('/', (req, res) => {
    try { return res.json({ success: true, data: deps.store.list(checkedQuery(req, ['market'])) }); }
    catch (error) { return failure(res, error); }
  });
  router.get('/runs/:id', (req, res) => {
    try { return res.json({ success: true, data: deps.store.getRun(checkedQuery(req, ['market']), req.params.id) }); }
    catch (error) { return failure(res, error); }
  });
  router.get('/runs/:id/reports/:stepId', (req, res) => {
    try {
      const market = checkedQuery(req, ['market', 'format']), { format } = req.query;
      if (format !== 'html' && format !== 'json') throw Error('请选择 HTML 或 JSON 报告');
      const bundle = buildWorkflowReport(deps.store.getReport(market, req.params.id, req.params.stepId));
      res.setHeader('Content-Disposition', `attachment; filename="research-workflow-${bundle.runId.slice(-12)}.${format}"`);
      // Export the hashed bytes directly; normal API JSON adds a requestId.
      return format === 'html' ? res.type('html').send(renderWorkflowReport(bundle)) : res.type('json').send(JSON.stringify(bundle, null, 2));
    } catch (error) { return failure(res, error); }
  });
  router.get('/evidence', (req, res) => {
    try {
      const market = checkedQuery(req, ['market', 'kind', 'id']);
      const { kind, id } = req.query;
      if (!evidenceKinds.includes(kind as WorkflowEvidenceKind) || typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$/.test(id)) throw Error('请选择固定证据类型和 ID');
      const data = deps.evidence(market, kind as WorkflowEvidenceKind, id);
      if (!data) return res.status(404).json({ success: false, reason: '保存证据不可核验' });
      return res.json({ success: true, data });
    } catch (error) { return failure(res, error); }
  });
  const command = (req: OwnerRequest, allowed: string[]) => {
    if (Object.keys(req.query).length || invalidFields(req.body, allowed)) throw Error('流程请求字段无效');
    if (!req.user?.user) throw Error('管理员身份不可核验');
    return { market: checkedMarket(req.body.market), actor: req.user.user, input: req.body.command };
  };
  router.post('/preview', (req, res) => {
    if (!deps.csrfValid(req)) return res.status(403).json({ success: false, reason: '请求验证失败，请刷新页面后重试' });
    try {
      const { market, actor, input } = command(req, ['market', 'command']);
      return res.json({ success: true, data: deps.store.preview(market, input, actor) });
    } catch (error) { return failure(res, error); }
  });
  router.post('/confirm', (req, res) => {
    if (!deps.csrfValid(req)) return res.status(403).json({ success: false, reason: '请求验证失败，请刷新页面后重试' });
    try {
      const { market, actor, input } = command(req, ['market', 'command', 'expiresAt', 'previewToken', 'acknowledge']);
      const match = /^(?:([0-9]+)|"([0-9]+)")$/.exec(req.get('If-Match') || '');
      const { expiresAt, previewToken, acknowledge } = req.body;
      if (!match) throw Error('确认须携带预览版本');
      const data = deps.store.confirm(market, input, { expectedRevision: Number(match[1] ?? match[2]),
        expiresAt, previewToken, acknowledge, requestId: req.get('Idempotency-Key') || '' }, actor);
      return res.json({ success: true, data });
    } catch (error) { return failure(res, error); }
  });
  return router;
}
