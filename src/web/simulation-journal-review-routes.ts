import express from 'express';
import type {reviewSimulationJournal} from '../features/simulation-journal-review';
import type {calculateSimulationLotAttribution} from '../features/simulation-lot-attribution';

export function createSimulationJournalReviewRouter(deps:{adminOnly:(req:express.Request,res:express.Response)=>boolean;review:(id:string)=>ReturnType<typeof reviewSimulationJournal>;attribution:(id:string)=>ReturnType<typeof calculateSimulationLotAttribution>}){
 const router=express.Router();router.use((req,res,next)=>{if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');next();});
 router.get('/:id',(req,res)=>{try{return res.json({success:true,data:deps.review(req.params.id)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟复盘不可用'});}});
 router.get('/:id/lot-attribution',(req,res)=>{try{if(Object.keys(req.query).length!==1||req.query.method!=='fifo')throw Error('请明确选择 FIFO 方法');return res.json({success:true,data:deps.attribution(req.params.id)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟批次归因不可用'});}});
 return router;
}
