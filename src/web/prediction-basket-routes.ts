import express from 'express';

export function createPredictionBasketRouter(deps:{adminOnly:(req:express.Request,res:express.Response)=>boolean;csrfValid:(req:express.Request)=>boolean;inputs:()=>unknown;preview:(input:any)=>unknown}){
 const router=express.Router();
 router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if(deps.adminOnly(req,res))next();});
 router.get('/inputs',(req,res)=>{try{if(Object.keys(req.query).length)throw Error('输入查询不接受额外字段');return res.json({success:true,data:deps.inputs()});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'已保存证据不可用'});}});
 router.post('/preview',(req,res)=>{if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});try{return res.json({success:true,data:deps.preview(req.body)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'情景预览不可用'});}});
 return router;
}
