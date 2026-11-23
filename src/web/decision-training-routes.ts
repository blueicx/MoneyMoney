import express from 'express';
import { createHash } from 'node:crypto';
import type { BlindSessionStore } from '../features/blind-sessions';
import type { MarketReplayStore } from '../features/market-replay';
import type { DecisionTrainingStore } from '../features/decision-training-store';
import type { DecisionRecord } from '../features/decision-intelligence';
import type { AuthPayload } from './auth';
import { trainingReplayAvailability } from '../features/decision-training-case';

const inspect = (input: unknown, fields: string[]) => {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !fields.includes(key))) throw Error('训练请求字段无效');
  const market = (input as { market?: unknown }).market;
  if (market !== 'stocks' && market !== 'crypto') throw Error('训练工作台只支持股票和虚拟币');
  return market;
};
const escape = (value: unknown) => String(value ?? '未知').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const yesNo = (value: unknown) => value === true ? '是' : value === false ? '否' : '未知';
type CaseRow = ReturnType<DecisionTrainingStore['get']>['record'];
function report(row: CaseRow) {
  const data = { schemaVersion: 1, id: row.id, previousId: row.previousId, confirmedAt: row.confirmedAt, recordHash: row.contentHash, snapshot: row.snapshot };
  return { ...data, contentHash: createHash('sha256').update(JSON.stringify(data)).digest('hex') };
}
function reportHtml(data: ReturnType<typeof report>) {
  const { blind, behavior, journal, replay } = data.snapshot;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>个人决策训练复盘</title><style>body{max-width:720px;margin:24px auto;padding:0 16px;font:15px/1.6 system-ui,sans-serif;color:#202635;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}th,td{border:1px solid #c4cad6;text-align:left;padding:8px}code{overflow-wrap:anywhere}@media print{@page{size:A4;margin:16mm}body{margin:0;padding:0}tr{break-inside:avoid}h2{break-after:avoid}}</style></head><body><h1>个人决策训练复盘</h1><p>${escape(data.snapshot.instrument)} · ${escape(data.snapshot.timeframe)} · ${escape(data.snapshot.availability)}</p><p>判断截止 ${escape(blind.knowledgeAt)} · 下一根已揭示材料可用 ${escape(blind.outcomeAt)}</p><table><thead><tr><th>核对项</th><th>已保存结果</th></tr></thead><tbody><tr><td>方向判断与已揭示方向</td><td>${escape(blind.direction)} / ${escape(blind.actual)}；一致 ${yesNo(behavior.directionCorrect)}</td></tr><tr><td>已声明结构化失效规则</td><td>${yesNo(behavior.declaredStructuredRule)}</td></tr><tr><td>已揭示材料触发失效</td><td>${yesNo(behavior.invalidationTriggered)}</td></tr><tr><td>明确回应遵守失效规则</td><td>${yesNo(behavior.invalidationAdhered)}</td></tr></tbody></table><h2>固定证据</h2><p>盲测 ${escape(blind.sessionId)} / ${escape(blind.judgmentId)}<br>盲测快照 Hash <code>${escape(blind.snapshotHash)}</code></p><p>日记：${journal ? escape(journal.id) + ' · 声明时间 ' + escape(journal.declaredAt) : '未选择'}</p><p>回放：${replay ? escape(replay.id) + ' / ' + escape(replay.frameId) + ' · 可用 ' + escape(replay.availableAt) : '未选择'}</p><p>${escape(data.snapshot.reason)}</p><p>归档 ${escape(data.id)} · ${escape(data.confirmedAt)}<br>报告 Hash <code>${escape(data.contentHash)}</code></p></body></html>`;
}

export function createDecisionTrainingRouter(deps: {
  adminOnly: (req: express.Request, res: express.Response) => boolean;
  csrfValid: (req: express.Request) => boolean;
  store: DecisionTrainingStore;
  blind: Pick<BlindSessionStore, 'list' | 'view'>;
  replay: Pick<MarketReplayStore, 'list' | 'view'>;
  listJournal: (market: 'stocks' | 'crypto', instrument: string) => DecisionRecord[];
}) {
  const router = express.Router();
  const owner = (req: express.Request) => (req as typeof req & { user?: AuthPayload }).user?.user || '';
  const fail = (res: express.Response, error: unknown) => {
    const reason = error instanceof Error ? error.message : '个人训练请求不可用';
    return res.status(/版本已变化|幂等/.test(reason) ? 409 : /不存在/.test(reason) ? 404 : 400).json({ success: false, reason });
  };
  router.use((req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (!deps.adminOnly(req, res)) return;
    if (req.method !== 'GET' && !deps.csrfValid(req)) { res.status(403).json({ success: false, reason: 'CSRF 校验失败' }); return; }
    next();
  });
  router.get('/sessions', (req, res) => {
    try {
      const market = inspect(req.query, ['market']);
      return res.json({ success: true, data: deps.blind.list(market).filter(row => row.status !== 'preview')
        .map(({ id, instrument, timeframe, status }) => ({ id, instrument, timeframe, status })) });
    } catch (error) { return fail(res, error); }
  });
  router.get('/sessions/:id/choices', (req, res) => {
    try {
      const market = inspect(req.query, ['market']), session = deps.blind.view(req.params.id);
      if (session.market !== market) throw Error('训练会话不存在');
      const mature = new Set(session.assessments.filter(row => row.mature && row.horizonBars === 1).map(row => row.decisionId));
      const judgments = session.decisions.filter(row => mature.has(row.id)).map(row => ({ id: row.id, direction: row.direction, knowledgeAt: new Date(row.knowledgeAt).toISOString() }));
      const journal = deps.listJournal(market, session.instrument).slice(-150).reverse().map(({ id, direction, createdAt }) => ({ id, direction, declaredAt: createdAt }));
      const replays = deps.replay.list(market).filter(row => row.instrument === session.instrument && row.status !== 'preview')
        .map(({ id, instrument, status }) => ({ id, instrument, status }));
      return res.json({ success: true, data: { judgments, journal, replays } });
    } catch (error) { return fail(res, error); }
  });
  router.get('/frames', (req, res) => {
    try {
      const market = inspect(req.query, ['market', 'sessionId', 'judgmentId', 'replayId']);
      const { sessionId, judgmentId, replayId } = req.query;
      if (typeof sessionId !== 'string' || typeof judgmentId !== 'string' || typeof replayId !== 'string') throw Error('请选择已揭示判断与回放');
      const session = deps.blind.view(sessionId), replay = deps.replay.view(replayId);
      if (session.market !== market || replay.market !== market || replay.instrument !== session.instrument) throw Error('回放或会话不存在');
      const cutoff = session.assessments.some(row => row.mature && row.decisionId === judgmentId) ?
        session.decisions.find(row => row.id === judgmentId)?.knowledgeAt : undefined;
      if (cutoff === undefined) throw Error('选择的判断尚未揭示');
      const data = replay.frames.flatMap(frame => {
        const at = trainingReplayAvailability(frame, replay.availability);
        return Number.isFinite(at) && at <= cutoff ? [{ id: frame.id, kind: frame.kind, availableAt: new Date(at).toISOString() }] : [];
      });
      return res.json({ success: true, data });
    } catch (error) { return fail(res, error); }
  });
  router.get('/', (req, res) => {
    try { return res.json({ success: true, data: deps.store.list(inspect(req.query, ['market']), owner(req)) }); }
    catch (error) { return fail(res, error); }
  });
  router.get('/:id', (req, res) => {
    try { return res.json({ success: true, data: deps.store.get(inspect(req.query, ['market']), req.params.id, owner(req)) }); }
    catch (error) { return fail(res, error); }
  });
  router.get('/:id/report', (req, res) => {
    try {
      const market = inspect(req.query, ['market', 'format']), { format } = req.query;
      if (format !== 'html' && format !== 'json') throw Error('请选择 HTML 或 JSON 报告');
      const data = report(deps.store.get(market, req.params.id, owner(req)).record);
      res.setHeader('Content-Disposition', `attachment; filename="decision-training-${data.id.slice(-12)}.${format}"`);
      return format === 'html' ? res.type('html').send(reportHtml(data)) : res.type('json').send(JSON.stringify(data, null, 2));
    } catch (error) { return fail(res, error); }
  });
  router.post('/preview', (req, res) => {
    try { return res.json({ success: true, data: deps.store.preview(inspect(req.body, ['market', 'command']), req.body.command, owner(req)) }); }
    catch (error) { return fail(res, error); }
  });
  router.post('/confirm', (req, res) => {
    try {
      const market = inspect(req.body, ['market', 'command', 'expiresAt', 'token', 'acknowledge']);
      const match = /^(?:([0-9]+)|"([0-9]+)")$/.exec(req.get('If-Match') || '');
      if (!match) throw Error('请提交预览版本');
      const { expiresAt, token, acknowledge } = req.body;
      const data = deps.store.confirm(market, req.body.command, { expectedRevision: Number(match[1] ?? match[2]), requestId: req.get('Idempotency-Key') || '',
        expiresAt, token, acknowledge }, owner(req));
      return res.json({ success: true, data });
    } catch (error) { return fail(res, error); }
  });
  return router;
}
