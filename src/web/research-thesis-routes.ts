import express from 'express';
import {MARKET_IDS,type MarketId} from '../features/research-contracts';
import type {ResearchThesisStore} from '../features/research-thesis-store';
import type {dailyResearchDesk} from '../features/daily-research-desk';
import type {buildCalendarReview} from '../features/event-calendar-review';
import type {quickResearchMoves} from '../features/quick-research-moves';
import {buildDeskBrief,renderDeskBrief} from '../features/desk-brief';
import type {AuthPayload} from './auth';
type Request=express.Request&{user?:AuthPayload};
type Response=express.Response;
function allowed(value:unknown,keys:string[]){
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw Error('请求字段无效');
}
function market(value:unknown):MarketId{
 if(typeof value!=='string'||!MARKET_IDS.includes(value as MarketId))throw Error('研究市场无效');
 return value as MarketId;
}
export function createResearchThesisRouter(deps:{thesis:ResearchThesisStore;desk:(scope:MarketId,includeThesisReviews?:boolean)=>ReturnType<typeof dailyResearchDesk>;
 calendarReview:(accountId?:string)=>Promise<ReturnType<typeof buildCalendarReview>>;
 quick?:(scope:MarketId,cutoff?:number,extended?:boolean)=>ReturnType<typeof quickResearchMoves>;
 drift?:(scope:MarketId)=>Parameters<typeof buildDeskBrief>[2];
 ledger?:(id:string)=>Parameters<typeof buildDeskBrief>[3];
 adminOnly:(req:Request,res:Response)=>boolean;csrfValid:(req:Request)=>boolean}){
 const router=express.Router();
 router.use((req:Request,res,next)=>{res.set('Cache-Control','private, no-store');if(deps.adminOnly(req,res))next();});
 const action=(work:(req:Request)=>unknown,write=false)=>(req:Request,res:Response)=>{
  if(write&&(!deps.csrfValid(req)||!req.user?.user))return res.status(403).json({success:false,reason:'请求验证失败'});
  try{if(write)allowed(req.query,[]);return res.json({success:true,data:work(req)});}catch(error){
   const reason=error instanceof Error?error.message:'';
   const recognized=/^(研究市场|研究项目|请求字段|论点或|论点请求|论点版本|论点预览|论点历史|项目版本|必须|条件|请填写|明确|幂等|缺少)/.test(reason);
   const status=/版本已变化|幂等/.test(reason)?409:/不存在/.test(reason)&&recognized?404:recognized?400:503;
   return res.status(status).json({success:false,reason:recognized?reason:'研究工作台暂时不可用'});
  }
 };
 router.get('/daily',action(req=>{
  allowed(req.query,['market','quick']);if(req.query.quick!==undefined&&req.query.quick!=='1')throw Error('请求字段无效');
  return deps.desk(market(req.query.market),req.query.quick==='1');
 }));
 router.get('/quick',async(req:Request,res:Response)=>{
  try{allowed(req.query,['market']);const scope=market(req.query.market);if(!deps.quick)throw Error('未配置快速研究');return res.json({success:true,data:await deps.quick(scope)});}
  catch{return res.status(400).json({success:false,reason:'快速研究需要明确市场，保存的自选可能暂不可核验'});}
 });
 router.get('/brief',async(req:Request,res:Response)=>{
  let scope:MarketId;
  const account=req.query.account;
  try{
   allowed(req.query,['market','account']);scope=market(req.query.market);
   if(account!==undefined&&(typeof account!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(account)||['constructor','prototype','__proto__'].includes(account)))throw Error();
  }catch{return res.status(400).json({success:false,reason:'请选择市场并检查模拟账户编号'});}
  try{
   const desk=deps.desk(scope,true);
   let ledger=null,drift=null;
   if(typeof account==='string'){
    try{ledger=deps.ledger?.(account);}catch{/* Return the same response for missing and unreadable accounts. */}
    if(!ledger)return res.status(404).json({success:false,reason:'指定模拟账本不可核验'});
   }
   try{drift=deps.drift?.(scope)??null;}catch{/* Report unknown coverage separately. */}
   if(!deps.quick)throw Error();
   const scan=await deps.quick(scope,Date.parse(desk.asOf),true);
   if(scan.market!==scope||desk.market!==scope)throw Error();
   const report=buildDeskBrief(desk,scan,drift,ledger);
   return res.json({success:true,data:{report,html:renderDeskBrief(report)}});
  }catch{return res.status(503).json({success:false,reason:'已保存的简报资料暂不可核验'});}
 });
 router.get('/calendar-review',async(req:Request,res:Response)=>{
  const account=req.query.account;
  if(Object.keys(req.query).some(key=>key!=='account')||
    account!==undefined&&(typeof account!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(account)||
      ['constructor','prototype','__proto__'].includes(account))){
   return res.status(400).json({success:false,reason:'模拟账户编号或查询字段无效'});
  }
  try{return res.json({success:true,data:await deps.calendarReview(account as string|undefined)});}
  catch{return res.status(503).json({success:false,reason:'本地日历关联当前不可用'});}
 });
 router.get('/theses/:id',action(req=>{
  allowed(req.query,['market','version']);
  const version=req.query.version;
  if(version!==undefined&&(typeof version!=='string'||!/^\d{1,2}$/.test(version)||Number(version)<1))throw Error('论点版本无效');
  return deps.thesis.read(market(req.query.market),String(req.params.id),version===undefined?undefined:Number(version));
 }));
 router.post('/theses/preview',action(req=>{
  allowed(req.body,['command']);
  return deps.thesis.preview(req.body.command,req.user!.user);
 },true));
 router.post('/theses/confirm',action(req=>{
  allowed(req.body,['command','acknowledge','expiresAt','previewToken']);
  const rev=/^(?:"([0-9]+)"|([0-9]+))$/.exec(req.get('If-Match')||'');
  if(!rev)throw Error('缺少明确版本');
  return deps.thesis.confirm(req.body.command,req.user!.user,{expectedRevision:Number(rev[1]??rev[2]),expiresAt:req.body.expiresAt,
   previewToken:req.body.previewToken,acknowledge:req.body.acknowledge,requestId:req.get('Idempotency-Key')||''});
 },true));
 return router;
}
