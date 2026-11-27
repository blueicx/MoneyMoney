import express from 'express';
import { getMethodology, listMethodologies, methodologyCatalogDigest } from '../features/methodology-catalog';
import { buildEvidenceGapMap, renderEvidenceGapCsv } from '../features/evidence-gap-map';
import { createWorkspaceSearchIndexCache, searchWorkspaceIndex, type WorkspaceSearchDocument } from '../features/workspace-search';
import { buildAuditTimeline, renderAuditCsv, type RawAuditEntry } from '../features/audit-timeline';
import { buildSourceHealthDashboard, type SourceHealthObservation } from '../features/source-health-dashboard';
import { EVIDENCE_MARKETS,type EvidenceMarket } from '../features/evidence-contract';

/**
 * Read-only insight endpoints: methodology, evidence gaps, cross-project
 * search, unified audit timeline and the long-window source health board.
 * None of these write, call a model or fetch an upstream provider.
 */

export interface InsightDependencies {
  adminOnly(req: express.Request, res: express.Response): boolean;
  gapRows(market?:EvidenceMarket): unknown[];
  searchDocuments(): WorkspaceSearchDocument[];
  auditEntries(): RawAuditEntry[];
  sourceObservations(market?:EvidenceMarket): SourceHealthObservation[];
  now?: () => number;
}

export function createInsightRouter(deps: InsightDependencies) {
  const router = express.Router();
  const clock = deps.now ?? Date.now;
  const searchIndex = createWorkspaceSearchIndexCache();
  const fail = (res: express.Response, error: unknown, status = 400) => res.status(status).json({ success: false, dataStatus: 'unavailable', reason: error instanceof Error ? error.message : '研究洞察不可用' });
  const marketScope=(req:express.Request)=>{
    const value=req.query.market;
    if(value!==undefined&&(typeof value!=='string'||!EVIDENCE_MARKETS.includes(value as EvidenceMarket)))throw Error('市场筛选无效');
    return value as EvidenceMarket|undefined;
  };
  const privatePaths = ['/evidence-gaps', '/workspace/search', '/audit/timeline', '/source-health/dashboard'];
  router.use('/methodology', (_req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    next();
  });
  router.use(privatePaths, (req, res, next) => {
    res.setHeader('Cache-Control', 'private, no-store');
    if (deps.adminOnly(req, res)) next();
  });

  router.get('/methodology', (_req, res) => {
    try {
      res.json({ success: true, dataStatus: 'historical', digest: methodologyCatalogDigest(), data: listMethodologies() });
    } catch (error) {
      fail(res, error);
    }
  });

  router.get('/methodology/:ref', (req, res) => {
    try {
      const entry = getMethodology(String(req.params.ref));
      if (!entry) return fail(res, Error('方法论不存在或版本不受支持'), 404);
      res.json({ success: true, dataStatus: 'historical', data: entry });
    } catch (error) {
      fail(res, error);
    }
  });

  router.get('/evidence-gaps', (req, res) => {
    try {
      const market=marketScope(req),rows=deps.gapRows(market);
      const map = buildEvidenceGapMap(market?rows.filter(row=>(row as {market?:string}|null)?.market===market):rows, clock());
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=evidence-gaps.csv');
        return res.status(200).send(renderEvidenceGapCsv(map));
      }
      if (req.query.format !== undefined) throw Error('仅支持 json 或 csv');
      res.json({ success: true, market:market||'all', ...map });
    } catch (error) {
      fail(res, error);
    }
  });

  router.get('/workspace/search', (req, res) => {
    try {
      const stringQuery=(key:string)=>{
        const value=req.query[key];
        if(value!==undefined&&typeof value!=='string')throw Error('检索筛选无效');
        return value as string|undefined;
      };
      const q=stringQuery('q')??'',offset=stringQuery('offset'),limit=stringQuery('limit'),expected=stringQuery('indexDigest');
      if(!q.trim()||q.length>200)throw Error('检索词必须为 1–200 字');
      if(expected!==undefined&&!/^[a-f0-9]{64}$/.test(expected))throw Error('检索索引标识无效');
      const index = searchIndex(deps.searchDocuments());
      if(expected!==undefined&&expected!==index.digest)return fail(res,Error('保存记录已变化，请重新搜索'),409);
      const data = searchWorkspaceIndex(index, q, row => row.ownerAdmin===true, {
        market: marketScope(req),
        types: stringQuery('types')?.split(',').filter(Boolean),
        from: stringQuery('from'),
        to: stringQuery('to'),
        limit: limit===undefined?undefined:Number(limit),
        offset: offset===undefined?undefined:Number(offset),
        now: index.latestUpdatedAt,
      });
      res.json({ success: true, dataStatus: data.total ? 'historical' : 'empty', ...data });
    } catch (error) {
      fail(res, error);
    }
  });

  router.get('/audit/timeline', (req, res) => {
    try {
      const timeline = buildAuditTimeline({
        entries: deps.auditEntries(),
        from: req.query.from === undefined ? undefined : String(req.query.from),
        to: req.query.to === undefined ? undefined : String(req.query.to),
        category: req.query.category === undefined ? undefined : String(req.query.category),
        projectId: req.query.projectId === undefined ? undefined : String(req.query.projectId),
        actor: req.query.actor === undefined ? undefined : typeof req.query.actor === 'string' ? req.query.actor : '',
        limit: req.query.limit === undefined ? undefined : Number(req.query.limit),
        now: clock(),
      });
      if (req.query.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=audit-timeline.csv');
        return res.status(200).send(renderAuditCsv(timeline));
      }
      if (req.query.format !== undefined) throw Error('仅支持 json 或 csv');
      res.json({ success: true, ...timeline });
    } catch (error) {
      fail(res, error);
    }
  });

  router.get('/source-health/dashboard', (req, res) => {
    try {
      const market=marketScope(req);
      const windowDays = req.query.windowDays === undefined ? 7 : Number(req.query.windowDays);
      if (!Number.isFinite(windowDays) || windowDays <= 0 || windowDays > 30) throw Error('健康窗口必须是 0–30 天');
      const observations=deps.sourceObservations(market);
      const data = buildSourceHealthDashboard({ observations:market?observations.filter(row=>row.market===market):observations, windowMs: windowDays * 86_400_000, now: clock() });
      res.json({ success: true, market:market||'all', ...data });
    } catch (error) {
      fail(res, error);
    }
  });

  return router;
}
