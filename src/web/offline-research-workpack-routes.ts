import express from 'express';
import path from 'node:path';
import { MARKET_IDS,type MarketId } from '../features/research-contracts';
import type { ResearchProjectStore } from '../features/research-projects';
import type { OfflineResearchWorkpack } from '../features/offline-research-workpack';
import type { OfflineWorkpackSources } from '../features/offline-research-workpack-sources';
import { sharedProjectId } from '../features/research-collaboration-space';
import type { AuthPayload } from './auth';

type Request=express.Request & {user?:AuthPayload};
type Response=express.Response;
function fields(input:unknown,expected:string[]){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!expected.includes(key)))throw Error('离线工作包请求字段无效');
}
function context(id:unknown,market:unknown){
  if(!sharedProjectId(id)||typeof market!=='string'||!MARKET_IDS.includes(market as MarketId))throw Error('研究项目不存在');
  return {id,market:market as MarketId};
}
const ok=(res:Response,data:unknown)=>res.json({success:true,data});
const failure=(res:Response,error:unknown)=>{
  const reason=error instanceof Error?error.message:'';
  const recognized=/^(研究项目不存在|项目版本已变化|批注版本已变化|请选择|所选|离线资料|复盘引用|报告必须|证据|工作包|离线工作包请求|原始|批注|相同批注|缺少有效|请明确|没有未保存|幂等)/.test(reason);
  const status=reason==='研究项目不存在'?404:/版本已变化|幂等|存在内容冲突/.test(reason)?409:recognized?400:503;
  return res.status(status).json({success:false,reason:recognized?reason:'离线工作包暂时不可用'});
};
export function createOfflineResearchWorkpackRouter(deps:{
  projects:Pick<ResearchProjectStore,'read'>; sources:OfflineWorkpackSources; store:OfflineResearchWorkpack;
  readerFile:string; adminOnly:(req:Request,res:Response)=>boolean; csrfValid:(req:Request)=>boolean;
}){
  const router=express.Router();
  router.use((req:Request,res,next)=>{
    res.set('Cache-Control','private, no-store');
    res.set('X-Content-Type-Options','nosniff');
    if(deps.adminOnly(req,res))next();
  });
  const project=(id:unknown,market:unknown)=>{
    const ref=context(id,market);
    try{const p=deps.projects.read(ref.id);if(p.market===ref.market)return p;}catch{/* Same result for invalid and unshared objects. */}
    throw Error('研究项目不存在');
  };
  const read=(work:(req:Request,res:Response)=>unknown)=>(req:Request,res:Response)=>{
    try{return work(req,res);}catch(error){return failure(res,error);}
  };
  const write=(work:(req:Request,actor:string)=>unknown)=>async(req:Request,res:Response)=>{
    if(!deps.csrfValid(req)||!req.user?.user)return res.status(403).json({success:false,reason:'请求验证失败，请刷新页面后重试'});
    try{fields(req.query,[]);return ok(res,await work(req,req.user.user));}catch(error){return failure(res,error);}
  };
  router.get('/reader',(_req,res)=>{
    // Kept outside public assets; the standalone document contains no private data.
    res.download(path.basename(deps.readerFile),'MoneyMoney-离线研究阅读器.html',{root:path.dirname(deps.readerFile),cacheControl:false});
  });
  router.get('/choices',read((req,res)=>{
    fields(req.query,['projectId','market']);
    const p=project(req.query.projectId,req.query.market);
    return ok(res,{project:{id:p.id,market:p.market,title:p.title,version:p.version},...deps.sources.choices(p)});
  }));
  router.post('/prepare',write(async req=>{
    fields(req.body,['projectId','market','projectVersion','selection']);
    const p=project(req.body.projectId,req.body.market);
    if(p.version!==req.body.projectVersion)throw Error('项目版本已变化，请重新选择资料');
    return deps.store.pack(p,await deps.sources.resolve(p,req.body.selection));
  }));
  router.get('/inbox',read((req,res)=>{
    fields(req.query,['projectId','market']);
    const {id,market}=context(req.query.projectId,req.query.market);
    return ok(res,deps.store.list(id,market).map(({id,manifest,annotations,conflicts,receivedAt})=>({
      id,manifestId:manifest.id,projectVersion:manifest.project.version,annotations,conflicts,receivedAt,
    })));
  }));
  router.post('/import/preview',write((req,actor)=>{
    fields(req.body,['file']);
    return deps.store.preview(req.body.file,actor);
  }));
  router.post('/import/confirm',write((req,actor)=>{
    fields(req.body,['file','expiresAt','previewToken','acknowledge','acceptConflicts']);
    const match=/^(?:([0-9]+)|"([0-9]+)")$/.exec(req.get('If-Match')||'');
    if(!match)throw Error('缺少有效版本');
    return deps.store.confirm(req.body.file,actor,{expectedRevision:Number(match[1]??match[2]),expiresAt:req.body.expiresAt,
      previewToken:req.body.previewToken,acknowledge:req.body.acknowledge,acceptConflicts:req.body.acceptConflicts,
      requestId:req.get('Idempotency-Key')||''});
  }));
  return router;
}
