import express from 'express';

export function createSimulationExecutionRouter(deps:{adminOnly:(req:any,res:any)=>boolean;csrfValid:(req:any)=>boolean;preview:(input:any)=>Promise<any>}){
 const router=express.Router();
 router.post('/preview',async(req,res)=>{
  if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');
  if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});
  try{
   const allowed=['snapshotId','market','instrument','currency','side','orderType','quantity','limitPrice','submittedAt','latencyMs','expiresAt','evaluateUntil','cancelRequestedAt','cancelLatencyMs','feeBps','participationPct','initialCash','initialPosition'],body=req.body;
   if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>!allowed.includes(key)))throw Error('模拟请求字段无效');
   const data=await deps.preview(body);return res.json({success:true,market:data.market,data,dataStatus:data.coverage?.dataStatus||'partial',source:'已保存历史快照与用户假设',reason:data.reason,executionEnabled:false,orderChanges:0});
  }catch(error){return res.status(400).json({success:false,dataStatus:'unavailable',reason:error instanceof Error?error.message:'模拟回放不可用',executionEnabled:false,orderChanges:0});}
 });
 return router;
}
