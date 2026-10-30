import express from 'express';

export function createPortfolioHedgingRouter(deps:{
 adminOnly:(req:any,res:any)=>boolean;
 csrfValid:(req:any)=>boolean;
 preview:(body:any)=>any;
}){
 const router=express.Router();
 router.post('/preview',async(req,res)=>{
  if(!deps.adminOnly(req,res))return;
  res.setHeader('Cache-Control','private, no-store');
  if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});
  try{
   const data=await deps.preview(req.body);
   res.json({success:true,market:data?.market||null,data,dataStatus:data?.partial?'partial':'cached',source:'已保存导入持仓、余额观察和明确的期权假设',reason:data?.reason,executionEnabled:false,orderChanges:0});
  }catch(error){
   res.status(400).json({success:false,dataStatus:'unavailable',executionEnabled:false,orderChanges:0,reason:error instanceof Error?error.message:'对冲比较不可用'});
  }
 });
 return router;
}
