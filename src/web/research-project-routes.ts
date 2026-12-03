import express from 'express';
import {renderProjectReport} from '../features/project-retrospective-report';
import type {ResearchProjectStore,ResearchProject} from '../features/research-projects';
import {renderResearchProjectVersionComparison} from '../features/research-project-version-comparison';

export function createResearchProjectRouter(store:ResearchProjectStore,reviewStatus?:()=>{intervalMs:number;batchLimit:number;updatedAt?:string;lastResult?:{checked:number;added:number;failed:number};nextAt?:number},
 comparisonSources?:(project:ResearchProject)=>NonNullable<Parameters<ResearchProjectStore['compareVersions']>[3]>){
 const router=express.Router();
 router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if((req as any).user?.role!=='admin'){res.status(403).json({success:false,dataStatus:'unavailable',reason:'研究项目及引用仅限管理员'});return;}next();});
 const fail=(res:express.Response,error:unknown)=>{const reason=error instanceof Error?error.message:'研究项目请求失败';res.status(reason.includes('版本已变化')?409:400).json({success:false,dataStatus:'failed',reason});};
 const envelope=(p:ResearchProject)=>({success:true,market:p.market,instrument:null,dataStatus:p.links.length?'historical':'empty',source:'私人研究项目与已保存的明确引用',updatedAt:p.updatedAt,reason:'项目仅保存研究元数据；引用不等于来源已核验有效，复查不会修改原结论、策略或订单',evidenceRefs:p.links.filter(r=>r.kind==='evidence').map(r=>r.id),data:p});
 const scoped=(req:express.Request)=>{const p=store.read(String(req.params.id));const market=req.method==='GET'?req.query.market:req.body?.market;if(market!==p.market)throw Error('研究项目市场上下文不匹配');return p;};
 router.get('/',(req,res)=>{try{const m=String(req.query.market||'');res.json({success:true,market:m,data:store.list(m,String(req.query.q||''))});}catch(e){fail(res,e);}});
 router.post('/',(req,res)=>{try{res.json(envelope(store.create(req.body)));}catch(e){fail(res,e);}});
 router.get('/review-status',(req,res)=>{try{const market=String(req.query.market||'');if(!['stocks','options','crypto','prediction'].includes(market))throw Error('研究项目市场无效');const data=reviewStatus?.()||null;res.json({success:true,market,instrument:null,dataStatus:!data?'unsupported':data.lastResult?.failed?'partial':data.updatedAt?'historical':'empty',source:'明确引用的本地复查调度',updatedAt:data?.updatedAt||null,reason:!data?'本地复查调度未配置':data.lastResult?.failed?'部分项目引用不可核验；保留原结论，仍可手动检查':'全局轮转，每5分钟最多5个项目；不采集、不调用模型、不创建订单',evidenceRefs:[],data});}catch(e){fail(res,e);}});
 router.get('/:id',(req,res)=>{try{res.json(envelope(scoped(req)));}catch(e){fail(res,e);}});
 router.get('/:id/versions',(req,res)=>{
  try{
   const p=scoped(req);if(Object.keys(req.query).length!==1)throw Error('版本目录只接受当前市场');
   res.json({success:true,market:p.market,data:store.versions(p.id)});
  }catch(e){fail(res,e);}
 });
 router.get('/:id/version-comparison',(req,res)=>{
  try{
   const p=scoped(req),{from,to}=req.query;
   if(Object.keys(req.query).length!==3||typeof from!=='string'||typeof to!=='string'||!/^\d{1,4}$/.test(from)||!/^\d{1,4}$/.test(to))throw Error('需要明确选择两个版本');
   const data=store.compareVersions(p.id,Number(from),Number(to),comparisonSources?.(p));
   res.json({success:true,market:p.market,data,reportHtml:renderResearchProjectVersionComparison(data)});
  }catch(e){fail(res,e);}
 });
 router.get('/:id/references',(req,res)=>{try{const p=scoped(req),data=store.referenceStates(p.id);res.json({success:true,market:p.market,instrument:null,dataStatus:data.some(r=>r.dataStatus==='unavailable')?'partial':data.length?'historical':'empty',source:'现有记录的只读关联状态',updatedAt:new Date().toISOString(),reason:'仅检查明确 ID；不更新固定引用、不创建或执行任务',evidenceRefs:p.links.filter(r=>r.kind==='evidence').map(r=>r.id),data});}catch(e){fail(res,e);}});
 router.get('/:id/retrospective',(req,res)=>{try{const p=scoped(req);if(Object.keys(req.query).some(key=>!['market','linkIds','includeReport'].includes(key))||typeof req.query.linkIds!=='string'||req.query.includeReport!==undefined&&req.query.includeReport!=='1')throw Error('复盘仅接受明确引用ID');const ids=req.query.linkIds.split(',');if(req.query.includeReport==='1'){const report=store.report(p.id,ids);res.json({success:true,market:p.market,dataStatus:'historical',data:report.retrospective,report,reportHtml:renderProjectReport(report)});}else res.json({success:true,market:p.market,dataStatus:'historical',data:store.retrospective(p.id,ids)});}catch(e){fail(res,e);}});
 router.post('/:id/links',(req,res)=>{try{const p=scoped(req);res.json(envelope(store.link(p.id,req.body.version,req.body.reference)));}catch(e){fail(res,e);}});
 router.post('/:id/conclusions',(req,res)=>{try{const p=scoped(req);res.json(envelope(store.conclude(p.id,req.body.version,{text:req.body.text,linkIds:req.body.linkIds})));}catch(e){fail(res,e);}});
 router.post('/:id/reviews/refresh',(req,res)=>{try{const p=scoped(req);res.json(envelope(store.refresh(p.id,req.body.version)));}catch(e){fail(res,e);}});
 router.post('/:id/reviews/:reviewId/resolve',(req,res)=>{try{const p=scoped(req);res.json(envelope(store.resolveReview(p.id,req.body.version,String(req.params.reviewId),req.body.note)));}catch(e){fail(res,e);}});
 router.get('/:id/export',(req,res)=>{try{const p=scoped(req),format=String(req.query.format||'json');if(!['json','markdown','html'].includes(format))throw Error('导出格式无效');if(format==='html'||req.query.linkIds!==undefined){if(!['json','html'].includes(format)||typeof req.query.linkIds!=='string')throw Error('完整报告必须明确选择2–6项引用');res.setHeader('Content-Disposition',`attachment; filename=research-report-${p.id}.${format}`);res.type(format==='html'?'text/html':'application/json').send(store.exportReport(p.id,req.query.linkIds.split(','),format as 'json'|'html'));}else res.type(format==='json'?'application/json':'text/markdown').send(store.export(p.id,format as 'json'|'markdown'));}catch(e){fail(res,e);}});
 return router;
}
