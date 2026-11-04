import express from 'express';

export function createPortfolioRiskPathRouter(deps:{adminOnly:(req:any,res:any)=>boolean;csrfValid:(req:any)=>boolean;preview:(body:any)=>Promise<any>}){
 const router=express.Router();
 router.post('/preview',async(req,res)=>{
  if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');
  if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});
  try{
   const input=req.body;if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!['recordId','ratePct','dividendYieldPct','feePerContractUsd','stages'].includes(key)))throw Error('路径请求字段无效');
   const data=await deps.preview(input);return res.json({success:true,data,dataStatus:data.partial?'partial':'cached',source:'已保存组合与快照',reason:data.reason,executionEnabled:false,orderChanges:0});
  }catch(error){return res.status(400).json({success:false,dataStatus:'unavailable',reason:error instanceof Error?error.message:'多阶段路径不可用',executionEnabled:false,orderChanges:0});}
 });
 return router;
}
