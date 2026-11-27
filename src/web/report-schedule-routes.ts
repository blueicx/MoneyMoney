import express from 'express';
import { MARKET_IDS,type MarketId } from '../features/research-contracts';
import type { ReportScheduleStore } from '../features/report-schedules';
import type { ReportScheduleManagement } from '../features/report-schedule-management';
import type { AuthPayload } from './auth';

type AdminRequest=express.Request&{user?:AuthPayload};
const marketOf=(input:unknown):MarketId=>{
  if(typeof input!=='string'||!MARKET_IDS.includes(input as MarketId))throw Error('请选择报告计划市场');
  return input as MarketId;
};
const bodyFields=(input:unknown,keys:string[])=>Boolean(input&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).every(key=>keys.includes(key)));
export function createReportScheduleRouter(store: ReportScheduleStore, deps: {
  adminOnly(req: express.Request, res: express.Response): boolean;
  csrfValid(req: express.Request): boolean;
  management: ReportScheduleManagement;
}) {
  const router=express.Router();
  const fail=(res:express.Response,error:unknown,status?:number)=>{
    const reason=error instanceof Error?error.message:'报告计划不可用';
    return res.status(status??(/版本已变化|幂等|证据或预览已变化/.test(reason)?409:/不存在/.test(reason)?404:400)).json({success:false,dataStatus:'unavailable',reason});
  };
  router.use((req,res,next)=>{
    res.setHeader('Cache-Control','private, no-store');
    if(!deps.adminOnly(req,res))return;
    if(req.method!=='GET'&&!deps.csrfValid(req))return fail(res,Error('CSRF 校验失败'),403);
    next();
  });
  router.get('/',(req,res)=>{
    try{
      let data;
      if(Object.keys(req.query).length){
        if(Object.keys(req.query).some(key=>!['market','projectId'].includes(key))||typeof req.query.projectId!=='string')throw Error('需要明确项目和市场');
        data=deps.management.list(marketOf(req.query.market),req.query.projectId).map(row=>{
          const proof=store.latestArchivedProof(row.id);
          return {...row,latestArchive:proof?{window:proof.window,runId:proof.runId,generatedAt:proof.generatedAt}:null};
        });
      }else data=store.list();
      return res.json({success:true,dataStatus:data.length?'historical':'empty',data});
    }catch(error){return fail(res,error);}
  });
  router.get('/:id',(req,res)=>{
    try{return res.json({success:true,data:store.get(String(req.params.id))});}
    catch(error){return fail(res,error,404);}
  });
  router.get('/:id/archive',(req,res)=>{
    try{
      if(Object.keys(req.query).some(key=>!['market','window','runId','format'].includes(key))||
         typeof req.query.window!=='string'||typeof req.query.runId!=='string'||
         (req.query.format!=='html'&&req.query.format!=='json'))throw Error('请选择固定报告时段与格式');
      const row=deps.management.archivedScope(marketOf(req.query.market),String(req.params.id));
      const format=req.query.format,report=store.archivedReport(row.id,req.query.window,req.query.runId,format);
      res.setHeader('Content-Disposition',`attachment; filename="scheduled-report-${report.runId.slice(0,12)}.${format}"`);
      res.setHeader('X-Artifact-Hash',report.hash);
      res.setHeader('X-Report-Run',report.runId);
      return res.type(format==='html'?'text/html':'application/json').send(report.bytes);
    }catch(error){return fail(res,error);}
  });
  router.post('/preview',(req:AdminRequest,res)=>{
    try{
      if(Object.keys(req.query).length||!req.user?.user||!bodyFields(req.body,['market','command']))throw Error('报告计划预览格式或身份无效');
      return res.json({success:true,data:deps.management.preview(marketOf(req.body.market),req.body.command,req.user.user)});
    }catch(error){return fail(res,error);}
  });
  router.post('/confirm',(req:AdminRequest,res)=>{
    try{
      if(Object.keys(req.query).length||!req.user?.user||!bodyFields(req.body,['market','command','expiresAt','token','acknowledge']))throw Error('报告计划确认格式或身份无效');
      const match=/^(?:([0-9]+)|"([0-9]+)")$/.exec(req.get('If-Match')||'');
      if(!match)throw Error('确认须携带预览版本');
      const data=deps.management.confirm(marketOf(req.body.market),req.body.command,{
        expectedVersion:Number(match[1]??match[2]),requestId:req.get('Idempotency-Key')||'',
        expiresAt:req.body.expiresAt,token:req.body.token,acknowledge:req.body.acknowledge,
      },req.user.user);
      return res.status(req.body.command?.kind==='create'?201:200).json({success:true,data});
    }catch(error){return fail(res,error);}
  });
  const mustConfirm=(_req:express.Request,res:express.Response)=>fail(res,Error('需要先预览并确认报告计划变更'),428);
  router.post('/',mustConfirm);
  router.patch('/:id',mustConfirm);
  router.delete('/:id',mustConfirm);
  router.post('/:id/preview',(req,res)=>{
    try{return res.json({success:true,data:store.preview(String(req.params.id))});}
    catch(error){return fail(res,error);}
  });
  router.post('/run-due',(_req,res)=>{
    try{return res.json({success:true,data:store.runDue()});}
    catch(error){return fail(res,error);}
  });
  return router;
}
