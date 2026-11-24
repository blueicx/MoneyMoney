import express from 'express';
import { createHash } from 'node:crypto';
import type { ResearchCollaboratorAccounts } from '../features/research-collaboration-accounts';
import type { ResearchCollaborationSpace } from '../features/research-collaboration-space';
import type { AuthPayload } from './auth';

type Request = express.Request & { user?: AuthPayload };
type Response = express.Response;
type Projects = { list(market: string, query?:string): { id:string; title:string; market:string }[] };
const owner = { role:'admin' } as const;
const cookieName = 'mm_research_session';
const root = '/api/private-research';
function fields(input: unknown, allowed: string[]) {
  if (!input || typeof input!=='object' || Array.isArray(input) || Object.keys(input).some(key=>!allowed.includes(key))) throw Error('请求字段无效');
}
function proof(req: Request) {
  const match=/^(?:([0-9]+)|"([0-9]+)")$/.exec(req.get('If-Match')||'');
  if (!match) throw Error('确认须携带预览版本');
  return {expectedRevision:Number(match[1]??match[2]),expiresAt:req.body.expiresAt,previewToken:req.body.previewToken,
    acknowledge:req.body.acknowledge,requestId:req.get('Idempotency-Key')||''};
}
const success=(res:Response,data:unknown)=>res.json({success:true,data});
const fail=(res:Response,status:number,reason:string)=>res.status(status).json({success:false,reason});
function failure(res:Response,error:unknown) {
  const message=error instanceof Error?error.message:'';
  if(message==='研究对象不存在')return fail(res,404,message);
  if(/版本已变化|幂等|预览已/.test(message))return fail(res,409,message);
  if(/^(账号操作无效|缺少有效|确认须携带|请求字段无效|搜索条件无效|授权范围无效|固定引用|账号不存在或状态已相同|协作账号已存在或目录已满|协作操作无效|研究内容为空|项目评论已达|项目修订已达|协作授权目录已满|请选择|项目搜索条件无效|项目时间线已达上限)/.test(message))return fail(res,400,message);
  if(/过于频繁/.test(message))return fail(res,429,'请求过于频繁，请稍后再试');
  return fail(res,503,'私人研究暂时不可用，请稍后重试');
}
function noStore(_req:Request,res:Response,next:express.NextFunction) {
  res.set('Cache-Control','private, no-store');
  res.set('X-Content-Type-Options','nosniff');
  next();
}
function escape(value:unknown) {
  return String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]!));
}
function exportProject(res:Response,project:Omit<ReturnType<ResearchCollaborationSpace['adminProject']>,'grants'>,format:'html'|'json') {
  const contentHash=createHash('sha256').update(JSON.stringify(project)).digest('hex');
  res.set('Content-Disposition','attachment; filename="private-research-'+project.id+'.'+format+'"');
  if(format==='json')return res.type('json').send(JSON.stringify({schemaVersion:1,contentHash,project},null,2));
  res.set('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
  const sections=[['研究问题',project.question],['假设',project.hypothesis],['反证',project.counterEvidence],['验收条件',project.acceptance]]
    .map(([title,value])=>'<h2>'+title+'</h2><p>'+escape(value)+'</p>').join('');
  return res.type('html').send('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    '<meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;; base-uri &apos;none&apos;">'+
    '<title>私人研究项目</title><style>body{font:16px/1.55 system-ui,sans-serif;max-width:56rem;margin:2rem auto;padding:0 1rem;overflow-wrap:anywhere}p{white-space:pre-wrap}@page{margin:14mm}@media print{body{padding:0;margin:0}h2{break-after:avoid}}</style>'+
    '<main><h1>'+escape(project.title)+'</h1><p>'+escape(project.market)+' · 项目版本 '+escape(project.version)+'</p>'+sections+
    '<h2>明确共享的固定引用</h2><ul>'+project.references.map(r=>'<li>'+escape(r.kind)+' · '+escape(r.id)+' · '+escape(r.hash)+'</li>').join('')+'</ul>'+
    '<h2>项目评论</h2>'+project.comments.map(c=>'<p>'+escape(c.at)+' · '+escape(c.text)+'</p>').join('')+
    '<p>此报告仅包含下载时有权读取的项目资料。内容 Hash：'+contentHash+'</p></main></html>');
}

export function createResearchCollaboratorRouter(accounts:ResearchCollaboratorAccounts,space:ResearchCollaborationSpace) {
  const router=express.Router();
  router.use(noStore);
  const token=(req:Request)=>/(?:^|;\s*)mm_research_session=([a-f0-9]{64})(?=;|$)/.exec(req.get('Cookie')||'')?.[1]??'';
  const loopback=(req:Request)=>['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress||'');
  const secure=(req:Request)=>(req.socket as import('node:tls').TLSSocket).encrypted===true||
    (loopback(req)&&req.get('X-Forwarded-Proto')==='https');
  const cookie=(req:Request)=>({httpOnly:true,sameSite:'strict' as const,secure:secure(req),path:root});
  router.post('/login',async(req,res)=>{
    // The custom header is required even before a session exists, preventing cross-site login forms.
    if(req.get('X-MM-Research-Login')!=='1'||['cross-site','same-site'].includes(req.get('Sec-Fetch-Site')||''))return fail(res,403,'请求验证失败');
    try {
      fields(req.query,[]);fields(req.body,['username','password']);
      if(!secure(req)&&!(loopback(req)&&['127.0.0.1','localhost','[::1]'].includes(req.hostname)))return fail(res,403,'协作登录需要 HTTPS');
      const session=await accounts.login(req.body.username,req.body.password,req.ip??req.socket.remoteAddress??'unknown',token(req));
      res.cookie(cookieName,session.token,{...cookie(req),expires:new Date(session.expiresAt)});
      return success(res,{account:session.account,expiresAt:session.expiresAt,csrfToken:accounts.csrfFor(session.token)});
    }catch(error){return error instanceof Error&&error.message==='账号或口令无效'?fail(res,401,error.message):failure(res,error);}
  });
  type Principal = NonNullable<ReturnType<ResearchCollaboratorAccounts['authenticate']>>;
  function member(write:boolean,work:(req:Request,principal:Principal,token:string)=>unknown,send:(res:Response,data:any,req:Request)=>unknown=success) {
    return (req:Request,res:Response)=>{
      try {
        // Resolve session and current grant in the same transaction; never attach this principal to the legacy API.
        const result=accounts.withSession(()=>{
          const value=token(req),p=accounts.authenticate(value);
          if(!p)return {error:401 as const};
          if(write&&!accounts.checkCsrf(value,req.get('X-MM-Research-CSRF')||''))return {error:403 as const};
          return {data:work(req,p,value)};
        });
        if(result.error)return fail(res,result.error,result.error===401?'协作会话已失效':'请求验证失败，请刷新页面后重试');
        return send(res,result.data,req);
      }catch(error){if(!res.headersSent)failure(res,error);}
    };
  }
  router.get('/session',member(false,(req,p,value)=>{
    fields(req.query,[]);return {account:{id:p.accountId,username:p.username},expiresAt:p.expiresAt,csrfToken:accounts.csrfFor(value)};
  }));
  router.post('/logout',member(true,(req,_p,value)=>{
    fields(req.query,[]);fields(req.body,[]);accounts.revoke(value);return null;
  },(res,data,req)=>{res.clearCookie(cookieName,cookie(req));return success(res,data);}));
  router.get('/projects',member(false,(req,p)=>{
    fields(req.query,['q']);const q=req.query.q;
    if(q!==undefined&&typeof q!=='string')throw Error('搜索条件无效');
    return space.list(p,q);
  }));
  router.get('/projects/:id',member(false,(req,p)=>{
    fields(req.query,[]);return space.read(p,String(req.params.id));
  }));
  router.get('/projects/:id/references/:linkId',member(false,(req,p)=>{
    fields(req.query,[]);return space.read(p,String(req.params.id),'view',String(req.params.linkId));
  }));
  router.get('/projects/:id/export',member(false,(req,p)=>{
    fields(req.query,['format']);
    const format=req.query.format;
    if(format!=='html'&&format!=='json')throw Error('请选择 HTML 或 JSON');
    return {project:space.read(p,String(req.params.id),'export'),format};
  },(res,result)=>exportProject(res,result.project,result.format)));
  router.post('/preview',member(true,(req,p)=>{
    fields(req.query,[]);fields(req.body,['command']);return space.preview(p,p.accountId,req.body.command);
  }));
  router.post('/confirm',member(true,(req,p)=>{
    fields(req.query,[]);fields(req.body,['command','expiresAt','previewToken','acknowledge']);
    return space.confirm(p,p.accountId,req.body.command,proof(req));
  }));
  router.use((_req,res)=>fail(res,404,'研究对象不存在'));
  return router;
}

export function createResearchCollaborationAdminRouter(deps:{
  adminOnly:(req:Request,res:Response)=>boolean;csrfValid:(req:Request)=>boolean;
  accounts:ResearchCollaboratorAccounts;projects:Projects;space:ResearchCollaborationSpace;
}) {
  const router=express.Router();
  router.use(noStore);
  router.use((req:Request,res,next)=>{if(deps.adminOnly(req,res))next();});
  const read=(work:(req:Request,res:Response)=>void)=>(req:Request,res:Response)=>{
    try {work(req,res);}catch(error){failure(res,error);}
  };
  router.get('/accounts',read((req,res)=>{fields(req.query,[]);success(res,deps.accounts.list());}));
  router.get('/projects',read((req,res)=>{
    fields(req.query,['market','q']);
    const {market,q}=req.query;
    if(typeof market!=='string'||!['stocks','options','crypto','prediction'].includes(market)||
      (q!==undefined&&typeof q!=='string'))throw Error('搜索条件无效');
    success(res,deps.projects.list(market,q).map(({id,title,market})=>({id,title,market})));
  }));
  router.get('/projects/:id',read((req,res)=>{fields(req.query,[]);success(res,deps.space.adminProject(owner,String(req.params.id)));}));
  function write(work:(req:Request,actor:string)=>unknown) {
    return async(req:Request,res:Response)=>{
      if(!deps.csrfValid(req)||!req.user?.user)return fail(res,403,'请求验证失败，请刷新页面后重试');
      try{fields(req.query,[]);return success(res,await work(req,req.user.user));}catch(error){return failure(res,error);}
    };
  }
  router.post('/accounts/preview',write((req,actor)=>{
    fields(req.body,['command']);return deps.accounts.previewChange(req.body.command,actor);
  }));
  router.post('/accounts/confirm',write((req,actor)=>{
    fields(req.body,['command','password','expiresAt','previewToken','acknowledge']);
    return deps.accounts.confirmChange(req.body.command,req.body.password,actor,proof(req));
  }));
  router.post('/grants/preview',write((req,actor)=>{
    fields(req.body,['command']);
    if(req.body.command?.kind!=='grant')throw Error('请求字段无效');
    return deps.space.preview(owner,actor,req.body.command);
  }));
  router.post('/grants/confirm',write((req,actor)=>{
    fields(req.body,['command','expiresAt','previewToken','acknowledge']);
    if(req.body.command?.kind!=='grant')throw Error('请求字段无效');
    return deps.space.confirm(owner,actor,req.body.command,proof(req));
  }));
  return router;
}
