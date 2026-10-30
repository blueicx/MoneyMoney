import express from 'express';
import type {PortfolioHedgeStore} from '../features/portfolio-hedge-store';

export function createPortfolioHedgingRouter(deps:{
 adminOnly:(req:any,res:any)=>boolean;
 csrfValid:(req:any)=>boolean;
 preview:(body:any)=>any;
 store?:PortfolioHedgeStore;
}){
 const router=express.Router();
 router.use((req,res,next)=>{if(!deps.adminOnly(req,res))return;res.setHeader('Cache-Control','private, no-store');if(req.method!=='GET'&&!deps.csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});next();});
 const fields=(value:any,allowed:string[])=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allowed.includes(key)))throw Error('请求字段无效');};
 const identity=(req:express.Request)=>{const key=String(req.get('idempotency-key')||'').trim(),version=String(req.get('if-match')||'').trim().replace(/^W\//,'').replace(/^"|"$/g,'');if(!/^[A-Za-z0-9._:-]{8,128}$/.test(key)||['__proto__','constructor','prototype'].includes(key))throw Error('需要有效 Idempotency-Key');if(!/^\d+$/.test(version)||!Number.isSafeInteger(Number(version)))throw Error('需要有效 If-Match 版本');return {key,version:Number(version)};};
 const fail=(res:express.Response,error:unknown)=>{const reason=error instanceof Error?error.message:'对冲研究不可用';return res.status(/版本冲突|幂等键已用于|预览Hash.*变化/.test(reason)?409:400).json({success:false,dataStatus:'unavailable',executionEnabled:false,orderChanges:0,reason});};
 router.post('/preview',async(req,res)=>{
  try{
   const data=deps.store?deps.store.preview(req.body):await deps.preview(req.body);
   res.json({success:true,market:data?.market||null,data,dataStatus:data?.partial?'partial':'cached',source:'已保存导入持仓、余额观察和明确的期权假设',reason:data?.reason,executionEnabled:false,orderChanges:0});
  }catch(error){fail(res,error);}
 });
 router.post('/confirm',(req,res)=>{try{fields(req.body,['input','previewHash','confirmationToken','expiresAt','acknowledge']);if(!deps.store)throw Error('对冲研究保存不可用');const {key,version}=identity(req),actor=String((req as any).user?.user||(req as any).user?.id||''),data=deps.store.confirm(req.body.input,req.body.previewHash,version,key,req.body.acknowledge===true,req.body.confirmationToken,req.body.expiresAt,actor);res.json({success:true,data,executionEnabled:false,orderChanges:0});}catch(error){fail(res,error);}});
 router.get('/',(req,res)=>{try{fields(req.query,['accountSource','accountId']);if(!deps.store||typeof req.query.accountSource!=='string'||typeof req.query.accountId!=='string')throw Error('需要明确账户身份');res.json({success:true,data:deps.store.list(req.query.accountSource,req.query.accountId),executionEnabled:false,orderChanges:0});}catch(error){fail(res,error);}});
 router.get('/:id',(req,res)=>{try{fields(req.query,['accountSource','accountId']);if(!deps.store||typeof req.query.accountSource!=='string'||typeof req.query.accountId!=='string')throw Error('需要明确账户身份');res.json({success:true,data:deps.store.get(req.query.accountSource,req.query.accountId,String(req.params.id)),executionEnabled:false,orderChanges:0});}catch(error){if(error instanceof Error&&error.message==='对冲研究记录不存在')return res.status(404).json({success:false,reason:error.message});fail(res,error);}});
 return router;
}
