import express from 'express';
export function createTokenEconomicsRouter(deps:{adminOnly:(req:any,res:any)=>boolean;csrfValid:(req:any)=>boolean;references:(instrument:string)=>unknown;preview:(input:any)=>unknown}){
 const router=express.Router();
 router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if(deps.adminOnly(req,res))next();});
 router.get('/references',(req,res)=>{try{const instrument=req.query.instrument;if(Object.keys(req.query).some(k=>k!=='instrument')||typeof instrument!=='string'||!/^crypto:[a-z0-9-]+:[A-Z0-9._-]{1,80}$/.test(instrument))throw Error('需要明确的已登记虚拟币标的');return res.json({success:true,data:deps.references(instrument)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'代币证据不可用'});}});
 router.post('/preview',(req,res)=>{if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});try{if(Object.keys(req.query).length)throw Error('请求字段无效');return res.json({success:true,data:deps.preview(req.body)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'代币经济预览不可用'});}});
 return router;
}
