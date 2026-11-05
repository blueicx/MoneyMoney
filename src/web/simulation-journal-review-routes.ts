import express from 'express';
import type {reviewSimulationJournal} from '../features/simulation-journal-review';

export function createSimulationJournalReviewRouter(deps:{adminOnly:(req:express.Request,res:express.Response)=>boolean;review:(id:string)=>ReturnType<typeof reviewSimulationJournal>}){
 const router=express.Router();router.use((req,res,next)=>{if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');next();});
 router.get('/:id',(req,res)=>{try{return res.json({success:true,data:deps.review(req.params.id)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟复盘不可用'});}});
 return router;
}
