import express from 'express';
import type {reviewSimulationJournal} from '../features/simulation-journal-review';
import type {calculateSimulationLotAttribution} from '../features/simulation-lot-attribution';
import type {listSimulationMarkReferences,previewSimulationMarkAttribution} from '../features/simulation-mark-attribution';
import {renderSimulationPeriodReconciliation,type listSimulationPeriodReferences,type previewSimulationPeriodReconciliation} from '../features/simulation-period-reconciliation';

export function createSimulationJournalReviewRouter(deps:{adminOnly:(req:express.Request,res:express.Response)=>boolean;review:(id:string)=>ReturnType<typeof reviewSimulationJournal>;attribution:(id:string)=>ReturnType<typeof calculateSimulationLotAttribution>;csrfValid?:(req:express.Request)=>boolean;markReferences?:(id:string)=>ReturnType<typeof listSimulationMarkReferences>;markPreview?:(input:unknown)=>ReturnType<typeof previewSimulationMarkAttribution>;
  periodReferences?:(id:string,from:string,to:string)=>ReturnType<typeof listSimulationPeriodReferences>;periodPreview?:(input:unknown)=>ReturnType<typeof previewSimulationPeriodReconciliation>}){
 const router=express.Router();router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if(!deps.adminOnly(req,res))return;next();});
 router.get('/:id',(req,res)=>{try{return res.json({success:true,data:deps.review(req.params.id)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟复盘不可用'});}});
 router.get('/:id/lot-attribution',(req,res)=>{try{if(Object.keys(req.query).length!==1||req.query.method!=='fifo')throw Error('请明确选择 FIFO 方法');return res.json({success:true,data:deps.attribution(req.params.id)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟批次归因不可用'});}});
 router.get('/:id/mark-attribution',(req,res)=>{try{
  if(!deps.markReferences||Object.keys(req.query).length)throw Error('组合估值引用请求无效');
  return res.json({success:true,data:deps.markReferences(req.params.id)});
 }catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'组合估值引用暂不可用'});}});
 router.post('/:id/mark-attribution',async(req,res)=>{
  if(!deps.csrfValid?.(req))return res.status(403).json({success:false,reason:'请求校验失败'});
  try{
   const body=req.body;
   if(!deps.markPreview||Object.keys(req.query).length||!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!['asOf','refs','journalRevision'].includes(k)))
    throw Error('组合估值请求字段无效');
   return res.json({success:true,data:await deps.markPreview({...body,accountId:req.params.id})});
  }catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'组合归因不可用'});}
 });
 router.get('/:id/period-reconciliation',(req,res)=>{
  try{
   const {from,to}=req.query;
   if(!deps.periodReferences||Object.keys(req.query).length!==2||typeof from!=='string'||typeof to!=='string')throw Error('需要明确的期初和期末');
   return res.json({success:true,data:deps.periodReferences(req.params.id,from,to)});
  }catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟组合期间引用不可读取'});}
 });
 router.post('/:id/period-reconciliation',async(req,res)=>{
  if(!deps.csrfValid?.(req))return res.status(403).json({success:false,reason:'请求校验失败'});
  try{
   const body=req.body;
   if(!deps.periodPreview||Object.keys(req.query).length||!body||typeof body!=='object'||Array.isArray(body)||
      Object.keys(body).some(k=>!['opening','closing','journalRevision'].includes(k)))throw Error('模拟组合期间请求字段无效');
   const data=await deps.periodPreview({...body,accountId:req.params.id});
   return res.json({success:true,data,reportHtml:renderSimulationPeriodReconciliation(data)});
  }catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟组合期间对账不可用'});}
 });
 return router;
}
