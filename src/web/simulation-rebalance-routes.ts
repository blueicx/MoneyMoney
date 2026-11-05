import express from 'express';
import type {previewSimulationRebalance} from '../features/simulation-rebalance';
export function createSimulationRebalanceRouter(deps:{adminOnly:(req:express.Request,res:express.Response)=>boolean;csrfValid:(req:express.Request)=>boolean;preview:(input:Parameters<typeof previewSimulationRebalance>[0])=>ReturnType<typeof previewSimulationRebalance>}){
 const router=express.Router();router.post('/preview',(req,res)=>{if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});try{return res.json({success:true,data:deps.preview(req.body),executionEnabled:false,orderChanges:0});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'模拟再平衡不可用'});}});return router;
}
