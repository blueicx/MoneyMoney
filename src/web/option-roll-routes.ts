import express from 'express';

export function createOptionRollRouter(deps:{adminOnly:(req:any,res:any)=>boolean;csrfValid:(req:any)=>boolean;preview:(body:any)=>unknown}){
 const router=express.Router();
 router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if(!deps.adminOnly(req,res))return;next();});
 router.post('/preview',(req,res)=>{if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});try{return res.json({success:true,data:deps.preview(req.body)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'期权展期比较不可用'});}});
 return router;
}
