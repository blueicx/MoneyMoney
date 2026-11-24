import express from 'express';
import {MARKET_IDS,type MarketId} from '../features/research-contracts';
import type {CustomIndicatorStore} from '../features/custom-indicator-store';
import {customIndicatorVersionRef,type CustomIndicatorHistory} from '../features/custom-indicator-history';
import {compileCustomIndicator} from '../features/custom-indicator-formula';
import type {AuthPayload} from './auth';
type Request=express.Request&{user?:AuthPayload};
type Response=express.Response;
function fields(value:unknown,keys:string[]){
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!keys.includes(k)))throw Error('请求字段无效');
}
function scope(value:unknown):MarketId{
  if(typeof value!=='string'||!MARKET_IDS.includes(value as MarketId))throw Error('请选择已有市场');
  return value as MarketId;
}
function failure(res:Response,error:unknown){
  const reason=error instanceof Error?error.message:'';
  const known=/^(请求字段|请选择|需要明确|固定版本|快照|同市场|保存快照|历史|缺少|指标|适配器|算式|窗口|数值|加减|除法|只允许|已保存时间|标识|版本|幂等)/.test(reason);
  const status=/版本已变化|幂等/.test(reason)?409:/不存在/.test(reason)&&known?404:known?400:503;
  return res.status(status).json({success:false,reason:known?reason:'指标预览暂时不可用'});
}
export function createCustomIndicatorRouter(deps:{store:CustomIndicatorStore;history:CustomIndicatorHistory;
  adminOnly:(req:Request,res:Response)=>boolean;csrfValid:(req:Request)=>boolean}){
  const router=express.Router();
  router.use((req:Request,res,next)=>{res.set('Cache-Control','private, no-store');if(deps.adminOnly(req,res))next();});
  const run=(work:(req:Request)=>unknown,write=false)=>async(req:Request,res:Response)=>{
    if(write&&(!deps.csrfValid(req)||!req.user?.user))return res.status(403).json({success:false,reason:'请求验证失败，请刷新页面后重试'});
    try{if(write)fields(req.query,[]);return res.json({success:true,data:await work(req)});}catch(error){return failure(res,error);}
  };
  router.get('/versions',run(req=>{
    fields(req.query,['market']);
    return deps.store.list(scope(req.query.market));
  }));
  router.get('/snapshots',run(req=>{
    fields(req.query,['market','adapter','version']);
    const {adapter,version}=req.query;
    if((adapter===undefined)!==(version===undefined)||version!==undefined&&(typeof version!=='string'||!/^\d{1,2}$/.test(version)))throw Error('需要明确的固定版本');
    return deps.history.choices(scope(req.query.market),adapter===undefined?null:customIndicatorVersionRef({id:adapter,version:Number(version)}));
  }));
  router.post('/compile',run(req=>{fields(req.body,['formula']);return compileCustomIndicator(req.body.formula);},true));
  router.post('/preview',run(req=>{
    fields(req.body,['market','selection']);
    return deps.history.preview(scope(req.body.market),req.body.selection);
  },true));
  router.post('/versions/preview',run(req=>{
    fields(req.body,['command']);
    return deps.store.preview(req.body.command,req.user!.user);
  },true));
  router.post('/versions/confirm',run(req=>{
    fields(req.body,['command','expiresAt','previewToken','acknowledge']);
    const match=/^(?:"([0-9]+)"|([0-9]+))$/.exec(req.get('If-Match')||'');
    if(!match)throw Error('缺少有效版本');
    return deps.store.confirm(req.body.command,req.user!.user,{expectedRevision:Number(match[1]??match[2]),requestId:req.get('Idempotency-Key')||'',
      expiresAt:req.body.expiresAt,previewToken:req.body.previewToken,acknowledge:req.body.acknowledge});
  },true));
  return router;
}
