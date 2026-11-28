import express from 'express';
import type {HistoricalUniverseStore} from '../features/historical-universe';
import {analyzeCrossSection,runRollingFactorValidation} from '../features/factor-cross-section';
import type {SavedFactorInput,previewSavedFactorCrossSection,previewSavedFactorRolling} from '../features/saved-factor-evidence';

export function createHistoricalUniverseRouter(store:Pick<HistoricalUniverseStore,'preview'|'confirm'|'list'|'read'>,csrfValid:(req:express.Request)=>boolean,saved?:{
 references:()=>unknown;preview:(input:SavedFactorInput)=>ReturnType<typeof previewSavedFactorCrossSection>;
 rolling:(input:Parameters<typeof previewSavedFactorRolling>[0])=>ReturnType<typeof previewSavedFactorRolling>;
}){
 const router=express.Router();
 router.use((req,res,next)=>{
  res.setHeader('Cache-Control','private, no-store');
  if((req as any).user?.role!=='admin')return res.status(403).json({success:false,reason:'历史标的池仅限管理员'});
  if(req.method!=='GET'&&!csrfValid(req))return res.status(403).json({success:false,reason:'CSRF 校验失败'});
  next();
 });
 const fail=(res:express.Response,error:unknown)=>{const reason=error instanceof Error?error.message:'历史标的池不可用';return res.status(/版本已变化|目录Hash已变化|请求ID已绑定/.test(reason)?409:400).json({success:false,dataStatus:'unavailable',reason});};
 const actor=(req:express.Request)=>{const value=(req as any).user?.user||(req as any).user?.id;if(typeof value!=='string'||!value.trim())throw Error('确认作者无效');return value;};
 router.get('/factor-references',(req,res)=>{try{
  if(Object.keys(req.query).length)throw Error('引用目录不接受查询字段');
  if(!saved)return res.status(503).json({success:false,reason:'保存因子读取尚未配置'});
  return res.json({success:true,data:saved.references(),reason:'仅列保存引用；计算时逐份核验 Hash，本地当时归档证明缺失则保持未知'});
 }catch(e){return fail(res,e);}});
 router.post('/factors/saved/rolling',(req,res)=>{try{
  if(Object.keys(req.query).length)throw Error('保存因子计算不接受查询字段');
  if(!saved)return res.status(503).json({success:false,reason:'保存因子读取尚未配置'});
  return res.json({success:true,data:saved.rolling(req.body)});
 }catch(e){return fail(res,e);}});
 router.post('/:id/factors/saved/preview',(req,res)=>{try{
  if(Object.keys(req.query).length||!req.body||typeof req.body!=='object'||Array.isArray(req.body)||Object.keys(req.body).some(k=>!['factorRef','outcomeRef','evaluationAsOf','quantiles'].includes(k)))throw Error('保存因子仅接受引用与计算参数字段');
  if(!saved)return res.status(503).json({success:false,reason:'保存因子读取尚未配置'});
  return res.json({success:true,data:saved.preview({...req.body,universeId:String(req.params.id)})});
 }catch(e){return fail(res,e);}});
 router.post('/preview',(req,res)=>{try{
  if(Object.keys(req.query).length)throw Error('预览不接受查询字段');
  return res.json({success:true,market:'stocks',dataStatus:'preview',data:store.preview(req.body,actor(req))});
 }catch(e){return fail(res,e);}});
 router.post('/confirm',(req,res)=>{try{
  const body=req.body,version=req.get('if-match')||'',requestId=req.get('idempotency-key')||'';
  if(Object.keys(req.query).length||!body||Array.isArray(body)||Object.keys(body).some(k=>!['input','expiresAt','previewHash','previewToken','acknowledge'].includes(k))||!/^(?:0|[1-9]\d*|"(?:0|[1-9]\d*)")$/.test(version)||!Number.isSafeInteger(Number(version.replace(/"/g,'')))||!requestId||requestId!==body.input?.requestId)throw Error('确认需要 If-Match 版本、匹配的 Idempotency-Key 和有效字段');
  const {input,...proof}=body;
  return res.status(201).json({success:true,market:'stocks',dataStatus:'historical',data:store.confirm(input,{...proof,expectedRevision:Number(version.replace(/"/g,''))},actor(req))});
 }catch(e){return fail(res,e);}});
 router.get('/',(req,res)=>{try{
  if(Object.keys(req.query).some(k=>k!=='asOf')||typeof req.query.asOf!=='string')throw Error('查询需要明确时点');
  const data=store.list(req.query.asOf);return res.json({success:true,market:'stocks',dataStatus:data.length?'historical':'empty',data,reason:'只显示该时点已保存的观察，不回填当前成员'});
 }catch(e){return fail(res,e);}});
 router.get('/:id',(req,res)=>{try{return res.json({success:true,market:'stocks',dataStatus:'historical',data:store.read(String(req.params.id))});}catch(e){return fail(res,e);}});
 router.post('/:id/factors/preview',(req,res)=>{try{
  const body=req.body;
  if(!body||Object.keys(body).some(k=>!['observations','quantiles'].includes(k))||!Array.isArray(body.observations))throw Error('横截面预演仅接受观测数组与分位组数');
  const universe=store.read(String(req.params.id));
  return res.json({success:true,market:'stocks',dataBasis:'client-declared-observations',pointInTimeAvailability:'unverified',futureInformationIsolationProven:false,...analyzeCrossSection({universe:{id:universe.id,contentHash:universe.contentHash,members:universe.members},observations:body.observations,quantiles:body.quantiles})});
 }catch(e){return fail(res,e);}});
 router.post('/:id/factors/rolling',(req,res)=>{try{
  const body=req.body;
  if(!body||Object.keys(body).some(k=>!['periods','trainPeriods','testPeriods','minSamples'].includes(k))||!Array.isArray(body.periods))throw Error('滚动检验仅接受观测期、训练期、检验期与最小样本');
  store.read(String(req.params.id));
  return res.json({success:true,market:'stocks',dataBasis:'client-declared-observations',pointInTimeAvailability:'unverified',futureInformationIsolationProven:false,...runRollingFactorValidation(body)});
 }catch(e){return fail(res,e);}});
 router.post('/',(_req,res)=>res.status(428).json({success:false,reason:'保存前请先预览并明确确认'}));
 return router;
}
