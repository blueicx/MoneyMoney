import express from 'express';

export function createPortfolioOptimizerRouter(deps:{adminOnly:(req:any,res:any)=>boolean;preview:(input:any)=>Promise<any>}){
 const router=express.Router();
 router.get('/preview',async(req,res)=>{
  if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');
  try{
   const allowed=['accountSource','accountId','balanceId','market','currency','maxWeightPct','cashReservePct','maxTurnoverPct','feeBps'];
   if(Object.keys(req.query).some(key=>!allowed.includes(key))||allowed.some(key=>typeof req.query[key]!=='string'||!String(req.query[key]).trim()))throw Error('需要明确账户、余额、市场、币种及全部约束字段');
   const input=Object.fromEntries(allowed.map(key=>[key,String(req.query[key])])),data=await deps.preview(input);
   res.json({success:true,market:data.market,data,dataStatus:data.riskStatus==='historical'?'historical':'partial',source:'已保存持仓、余额和本地历史',reason:data.reason,executionEnabled:false,orderChanges:0});
  }catch(error){res.status(400).json({success:false,dataStatus:'unavailable',executionEnabled:false,orderChanges:0,reason:error instanceof Error?error.message:'组合候选不可用'});}
 });
 return router;
}
