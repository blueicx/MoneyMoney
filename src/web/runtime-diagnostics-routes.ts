import express from 'express';
import tls from 'node:tls';

type OriginCertificate = {
  status: 'valid' | 'expiring' | 'expired' | 'unknown';
  expiresAt?: string;
  daysLeft?: number;
};

export async function probeOriginCertificate(base: string | undefined, connect = tls.connect): Promise<OriginCertificate> {
  if (!base) return {status:'unknown'};
  let url: URL;
  try { url = new URL(base); } catch { return {status:'unknown'}; }
  if (url.protocol !== 'https:' || url.port || !url.hostname || url.username || url.password) return {status:'unknown'};
  // Only inspect the local TLS terminator. Never follow an HTTP header, redirect or external DNS.
  return new Promise(resolve => {
    let socket: tls.TLSSocket;
    const finish = (result: OriginCertificate) => {
      clearTimeout(timer);
      resolve(result);
      socket?.destroy();
    };
    const timer = setTimeout(() => finish({status:'unknown'}), 2500);
    try {
      socket = connect({host:'127.0.0.1',port:443,servername:url.hostname,rejectUnauthorized:true});
      socket.once('error', (error: NodeJS.ErrnoException) =>
        finish({status:error.code === 'CERT_HAS_EXPIRED' ? 'expired' : 'unknown'}));
      socket.once('secureConnect', () => {
        const end = Date.parse(socket.getPeerCertificate()?.valid_to);
        if (!socket.authorized || !Number.isFinite(end)) return finish({status:'unknown'});
        const daysLeft = Math.floor((end-Date.now()) / 86400000);
        finish({status:daysLeft < 0 ? 'expired' : daysLeft < 14 ? 'expiring':'valid',
          daysLeft,expiresAt:new Date(end).toISOString()});
      });
    } catch { finish({status:'unknown'}); }
  });
}
import type {createRuntimeObservability} from '../features/runtime-observability';
export function createRuntimeDiagnosticsRouter(runtime:ReturnType<typeof createRuntimeObservability>,build:()=>unknown){
 const router=express.Router();router.use((req,res,next)=>{res.setHeader('Cache-Control','private, no-store');if((req as any).user?.role!=='admin'){res.status(403).json({success:false,reason:'运行诊断仅限管理员'});return;}next();});
 router.get('/',async(req,res)=>{if(Object.keys(req.query).length){res.status(400).json({success:false,reason:'诊断不接受URL、路径或筛选参数'});return;}res.json({success:true,data:{...runtime.diagnostics(),summary:runtime.snapshot(),build:build(),originCertificate:await probeOriginCertificate(process.env.MONEYMONEY_PUBLIC_BASE_URL)},reason:'只读进程内诊断；不修改网络、不发起模型或交易操作'});});return router;
}
