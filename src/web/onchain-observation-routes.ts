import express from 'express';
import {normalizeOnchainAddress} from '../features/onchain-observations';
export function createOnchainObservationRouter(deps:{adminOnly:(req:any,res:any)=>boolean;csrfValid:(req:any)=>boolean;references:(query:{chain:'bitcoin'|'ethereum';address:string;contract?:string})=>unknown;preview:(input:any)=>unknown}){
 const router=express.Router();router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if(deps.adminOnly(req,res))next();});
 router.get('/references',(req,res)=>{try{if(Object.keys(req.query).some(k=>!['chain','address','contract'].includes(k))||!['bitcoin','ethereum'].includes(String(req.query.chain)))throw Error('观察链或查询字段无效');const chain=req.query.chain as 'bitcoin'|'ethereum',address=normalizeOnchainAddress(chain,req.query.address),contract=req.query.contract===undefined?undefined:normalizeOnchainAddress('ethereum',req.query.contract);if(chain==='bitcoin'&&contract!==undefined)throw Error('Bitcoin 不接受代币合约');return res.json({success:true,data:deps.references({chain,address,...(contract?{contract}:{})})});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'保存的链上证据不可用'});}});
 router.post('/preview',(req,res)=>{if(!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});try{if(Object.keys(req.query).length)throw Error('预览查询字段无效');return res.json({success:true,data:deps.preview(req.body)});}catch(error){return res.status(400).json({success:false,reason:error instanceof Error?error.message:'链上观察预览不可用'});}});
 return router;
}
