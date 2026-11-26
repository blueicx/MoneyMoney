import express from 'express';
import { previewPositionSizing } from '../features/position-sizing';
import { buildCorrelationMatrix, renderCorrelationCsv } from '../features/correlation-matrix';
import { buildSignalBoard } from '../features/strategy-signal-board';
import type { buildSavedSignalBoard } from '../features/saved-signal-board';
import { renderSavedCorrelationCsv, type buildSavedCorrelation } from '../features/saved-correlation';
import type { previewSavedPositionSizing } from '../features/saved-position-sizing';

/** Pure analysis previews. They never persist results or touch an account. */
export function createAnalysisPreviewRouter(deps: {
  adminOnly(req: express.Request, res: express.Response): boolean;
  csrfValid(req: express.Request): boolean;
  savedSignals?(input:unknown):ReturnType<typeof buildSavedSignalBoard>;
  listSignals?(market: string, instrument?: string): unknown[];
  savedCorrelation?(input:unknown):ReturnType<typeof buildSavedCorrelation>;
  savedSizing?(input:unknown):ReturnType<typeof previewSavedPositionSizing>;
  listSizingReferences?(market:'stocks'|'crypto',kind:'backtest'|'brier'):Array<{id:string;hash:string;frozenAt:string|null;instrument?:string}>;
}) {
  const router = express.Router();
  const fail = (res: express.Response, error: unknown, status = 400) => res.status(status).json({ success: false, dataStatus: 'unavailable', reason: error instanceof Error ? error.message : '分析预览不可用' });
  const ownedPaths = ['/position-sizing', '/correlation-matrix', '/signals'];
  router.use((req, res, next) => {
    if (!ownedPaths.some(prefix => req.path === prefix || req.path.startsWith(prefix + '/'))) return next();
    res.setHeader('Cache-Control', 'private, no-store');
    if (!deps.adminOnly(req, res)) return;
    if (req.method !== 'GET' && !deps.csrfValid(req)) return fail(res, Error('CSRF 校验失败'), 403);
    next();
  });

  router.post('/position-sizing/preview', (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['stats', 'bankroll', 'currency', 'maxFraction', 'minimumSamples'].includes(key))) throw Error('仓位请求包含未支持字段');
      res.json({ success: true, ...previewPositionSizing(body), inputProvenance: 'caller-supplied-hypothesis' });
    } catch (error) {
      fail(res, error);
    }
  });

  router.get('/position-sizing/saved/references',(req,res)=>{
    try{
      if(!deps.listSizingReferences)return fail(res,Error('保存仓位目录暂不可用'),503);
      const {market,kind}=req.query;
      if(Object.keys(req.query).some(key=>key!=='market'&&key!=='kind')||
        (market!=='stocks'&&market!=='crypto')||(kind!=='backtest'&&kind!=='brier'))throw Error('保存统计市场或引用类型无效');
      return res.json({success:true,data:{records:deps.listSizingReferences(market,kind)}});
    }catch(error){return fail(res,error);}
  });

  router.post('/position-sizing/saved',async(req,res)=>{
    try{
      if(!deps.savedSizing)return fail(res,Error('保存仓位预览暂不可用'),503);
      if(Object.keys(req.query).length)throw Error('保存仓位查询字段无效');
      return res.json({success:true,data:await deps.savedSizing(req.body)});
    }catch(error){return fail(res,error);}
  });

  router.post('/correlation-matrix/preview', (req, res) => {
    try {
      const body = req.body;
      if (!body || typeof body !== 'object' || Object.keys(body).some(key => !['series', 'minSamples', 'format'].includes(key))) throw Error('相关性请求包含未支持字段');
      const matrix = buildCorrelationMatrix({ series: body.series, minSamples: body.minSamples });
      if (body.format === 'csv') {
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename=correlation-matrix.csv');
        return res.status(200).send(renderCorrelationCsv(matrix));
      }
      if (body.format !== undefined && body.format !== 'json') throw Error('仅支持 json 或 csv');
      res.json({ success: true, ...matrix });
    } catch (error) {
      fail(res, error);
    }
  });

  router.post('/correlation-matrix/saved',async(req,res)=>{
    try{
      if(!deps.savedCorrelation)return fail(res,Error('保存快照相关性暂不可用'),503);
      const body=req.body;
      if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(req.query).length)throw Error('相关性请求字段无效');
      const {format,...input}=body;
      if(format!==undefined&&format!=='json'&&format!=='csv')throw Error('仅支持 json 或 csv');
      const result=await deps.savedCorrelation(input);
      res.setHeader('X-Report-Hash',result.contentHash);
      if(format==='csv'){
        res.attachment('saved-correlation-matrix.csv').type('text/csv; charset=utf-8');
        return res.status(200).send(renderSavedCorrelationCsv(result));
      }
      return res.json({success:true,data:result});
    }catch(error){return fail(res,error);}
  });

  router.get('/signals/saved', (req,res)=>{
    try{
      if(!deps.savedSignals)return fail(res,Error('封存信号看板暂不可用'),503);
      return res.json({success:true,data:deps.savedSignals(req.query)});
    }catch(error){return fail(res,error);}
  });

  router.get('/signals', (req, res) => {
    try {
      if (!deps.listSignals) throw Error('信号存储未接线');
      const instrument = req.query.instrument === undefined ? undefined : String(req.query.instrument);
      const asOf = req.query.asOf === undefined ? undefined : Date.parse(String(req.query.asOf));
      if (req.query.asOf !== undefined && !Number.isFinite(asOf)) throw Error('信号时点无效');
      const board = buildSignalBoard({ signals: deps.listSignals(String(req.query.market ?? ''), instrument), market: String(req.query.market ?? ''), instrument, asOf });
      res.json({ success: true, ...board });
    } catch (error) {
      fail(res, error);
    }
  });

  return router;
}
