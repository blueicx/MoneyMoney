import express from 'express';
import type {CashflowLedger} from '../features/portfolio-cashflow-ledger';
import type {reconcileCashflowEvidence} from '../features/portfolio-cashflow-reconciliation';

type Reconcile=(accountSource:string,accountId:string,before:string,after:string)=>ReturnType<typeof reconcileCashflowEvidence>;
export function createPortfolioCashflowRouter(store:CashflowLedger,csrfValid:(req:express.Request)=>boolean,reconcile?:Reconcile){
 const router=express.Router();
 router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if((req as any).user?.role!=='admin'){res.status(403).json({success:false,reason:'现金流证据仅限管理员'});return;}if(req.method!=='GET'&&!csrfValid(req)){res.status(403).json({success:false,reason:'CSRF 校验失败'});return;}next();});
 const fields=(value:Record<string,unknown>,allow:string[])=>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!allow.includes(key)))throw Error('请求字段无效');};
 const identity=(req:express.Request)=>{const key=String(req.get('idempotency-key')||'').trim(),header=String(req.get('if-match')||'').trim().replace(/^W\//,'').replace(/^"|"$/g,'');if(!/^[A-Za-z0-9._:-]{8,128}$/.test(key)||['__proto__','constructor','prototype'].includes(key))throw Error('需要有效 Idempotency-Key');if(!/^\d+$/.test(header)||!Number.isSafeInteger(Number(header)))throw Error('需要有效 If-Match 版本');return {key,version:Number(header)};};
 const fail=(res:express.Response,error:unknown)=>{const message=error instanceof Error?error.message:'现金流证据不可用';return res.status(/版本冲突|幂等键已用于/.test(message)?409:400).json({success:false,reason:message});};
 router.get('/reconcile',(req,res)=>{try{fields(req.query as Record<string,unknown>,['accountSource','accountId','before','after']);if(!reconcile||['accountSource','accountId','before','after'].some(key=>typeof req.query[key]!=='string'))throw Error('需要明确账户和两个导入版本');const data=reconcile(String(req.query.accountSource),String(req.query.accountId),String(req.query.before),String(req.query.after));res.json({success:true,data,dataStatus:data.dataStatus,executionEnabled:false});}catch(error){fail(res,error);}});
 router.get('/',(req,res)=>{try{fields(req.query as Record<string,unknown>,['accountSource','accountId']);if(typeof req.query.accountSource!=='string'||typeof req.query.accountId!=='string')throw Error('需要明确账户身份');const data=store.list(req.query.accountSource,req.query.accountId);res.json({success:true,data,dataStatus:data.records.length?'partial':'empty',executionEnabled:false});}catch(error){fail(res,error);}});
 router.post('/preview',(req,res)=>{try{fields(req.body,['accountSource','accountId','accountVersionId','sourceName','events']);const {key,version}=identity(req);const data=store.preview(req.body,version,key);res.status(201).json({success:true,data,dataStatus:'partial',executionEnabled:false});}catch(error){fail(res,error);}});
 router.post('/previews/:id/confirm',(req,res)=>{try{fields(req.body,['contentHash','acknowledge']);const {key,version}=identity(req);const data=store.confirm(String(req.params.id),String(req.body.contentHash||''),version,key,req.body.acknowledge===true);res.json({success:true,data,dataStatus:'partial',executionEnabled:false});}catch(error){fail(res,error);}});
 return router;
}
