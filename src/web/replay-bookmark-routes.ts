import express from 'express';
import type {AuthPayload} from './auth';
import type {ReplayBookmarkStore} from '../features/replay-bookmark-store';
import {MARKET_IDS,type MarketId} from '../features/research-contracts';
type Request=express.Request&{user?:AuthPayload};
type Response=express.Response;

export function createReplayBookmarkRouter(deps:{store:ReplayBookmarkStore;
 adminOnly:(req:Request,res:Response)=>boolean;csrfValid:(req:Request)=>boolean}){
 const router=express.Router();
 router.use((req:Request,res,next)=>{res.set('Cache-Control','private, no-store');if(deps.adminOnly(req,res))next();});
 const guard=(handler:(req:Request)=>unknown,write=false)=>(req:Request,res:Response)=>{
  if(write&&(!deps.csrfValid(req)||!req.user?.user))return res.status(403).json({success:false,reason:'请求验证失败'});
  try{return res.json({success:true,data:handler(req)});}
  catch(error){
   const known=error instanceof Error&&/^(书签|私人回放书签)/.test(error.message);
   const reason=known?error.message:'回放书签当前不可用';
   const status=!known||/存储不可用|历史不可核验/.test(reason)?503:/不存在/.test(reason)?404:/版本变化|幂等冲突/.test(reason)?409:400;
   return res.status(status).json({success:false,reason});
  }
 };
 const scope=(req:Request)=>{
  const market=req.query.market;
  if(Object.keys(req.query).some(key=>key!=='market')||!MARKET_IDS.includes(market as MarketId))throw Error('书签市场或查询字段无效');
  return market as MarketId;
 };
 const input=(req:Request,keys:string[])=>{
  if(Object.keys(req.query).length||!req.body||typeof req.body!=='object'||Array.isArray(req.body)||
    Object.keys(req.body).some(key=>!keys.includes(key)))throw Error('书签请求字段无效');
  return req.body;
 };
 router.get('/',guard(req=>deps.store.list(scope(req))));
 router.get('/:id',guard(req=>deps.store.read(scope(req),String(req.params.id))));
 router.post('/preview',guard(req=>deps.store.preview(input(req,['command']).command,req.user!.user),true));
 router.post('/confirm',guard(req=>{
  const body=input(req,['command','expiresAt','token','acknowledge']);
  const version=/^(?:"(\d+)"|(\d+))$/.exec(req.get('If-Match')||'');
  if(!version)throw Error('书签确认需要有效版本');
  return deps.store.confirm(body.command,req.user!.user,{revision:Number(version[1]??version[2]),expiresAt:body.expiresAt,
   token:body.token,acknowledge:body.acknowledge,idempotencyKey:req.get('Idempotency-Key')||''});
 },true));
 return router;
}
