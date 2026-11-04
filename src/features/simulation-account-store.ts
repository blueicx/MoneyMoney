import {createHash,createHmac,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import type {SQLiteStateStore} from '../storage/sqlite-state';

type State=Pick<SQLiteStateStore,'get'|'set'|'transaction'|'health'|'appendAudit'>;
type Input={accountId:string;currency:string;initialCash:string;maxOrderAmount:string;maxPositionAmount:string};
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const validHash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const validKey=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,64}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const requestKey=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9._:-]{8,128}$/.test(v)&&!['constructor','prototype','__proto__'].includes(v);
const amount=(v:unknown,positive=false)=>{if(typeof v!=='string'||!/^\d{1,12}(?:\.\d{1,8})?$/.test(v))throw Error('金额必须是最多八位小数的非负十进制文本');const [whole,frac='']=v.split('.'),units=BigInt(whole)*100000000n+BigInt(frac.padEnd(8,'0'));if(positive&&units===0n)throw Error('风险上限必须大于零');const normalized=(units/100000000n).toString(),tail=(units%100000000n).toString().padStart(8,'0').replace(/0+$/,'');return normalized+(tail?'.'+tail:'');};
const normalize=(input:Input)=>{if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['accountId','currency','initialCash','maxOrderAmount','maxPositionAmount'].includes(k))||!validKey(input.accountId)||typeof input.currency!=='string'||!/^[A-Z]{3,8}$/.test(input.currency))throw Error('模拟账户身份、币种或字段无效');return {accountId:input.accountId,currency:input.currency,initialCash:amount(input.initialCash),maxOrderAmount:amount(input.maxOrderAmount,true),maxPositionAmount:amount(input.maxPositionAmount,true)};};
const key=(id:string)=>'simulation-account:v1:'+id;

/** Separate simulated account. Creation is explicit and never touches execution accounts. */
export class SimulationAccountStore {
 private secret=randomBytes(32);
 constructor(private state:State,private now=Date.now){}
 private read(id:string):any|null {if(!validKey(id)||!this.state.health.ok)throw Error('模拟账户存储或身份无效');const row=this.state.get<any>(key(id));if(!this.state.health.ok)throw Error('模拟账户存储不可用');if(!row)return null;const {contentHash,...body}=row;if(!validHash(contentHash)||digest(body)!==contentHash||row.version!==1||row.revision!==1||row.account?.accountId!==id||row.account?.executionEnabled!==false)throw Error('模拟账户记录不可核验');return structuredClone(row);}
 get(id:string){return this.state.transaction(()=>this.read(id));}
 private sign(hash:string,revision:number,expiresAt:number){return createHmac('sha256',this.secret).update(JSON.stringify({hash,revision,expiresAt})).digest('hex');}
 preview(input:Input){const account=normalize(input);return this.state.transaction(()=>{const revision=this.read(account.accountId)?.revision||0;if(revision!==0)throw Error('模拟账户已存在');const body={version:1,revision,account:{accountId:account.accountId,currency:account.currency,cash:account.initialCash,positions:[],maxOrderAmount:account.maxOrderAmount,maxPositionAmount:account.maxPositionAmount,executionEnabled:false},reason:'仅创建独立模拟账户，初始现金与风险上限均为用户假设。'};const contentHash=digest(body),expiresAt=this.now()+300000;if(!Number.isSafeInteger(expiresAt))throw Error('预览时间无效');return {...body,contentHash,expiresAt,confirmationToken:this.sign(contentHash,revision,expiresAt)};});}
 confirm(input:Input,previewHash:string,revision:number,requestId:string,acknowledge:boolean,confirmationToken:string,expiresAt:number,actor:string){
  if(acknowledge!==true||!validHash(previewHash)||!validHash(confirmationToken)||!Number.isSafeInteger(revision)||revision<0||!requestKey(requestId)||!Number.isSafeInteger(expiresAt)||typeof actor!=='string'||!actor.trim()||actor.length>200)throw Error('需要明确确认、版本、预览凭据和幂等键');
  const normalized=normalize(input),requestHash=digest({input:normalized,previewHash,revision,confirmationToken,expiresAt,actor});
  return this.state.transaction(()=>{const prior=this.read(normalized.accountId);if(prior&&prior.requestId===requestId){if(prior.requestHash!==requestHash)throw Error('幂等键已用于其他内容');return prior;}if(prior||revision!==0)throw Error('模拟账户版本冲突');const expected=this.sign(previewHash,revision,expiresAt);if(!timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(confirmationToken,'hex')))throw Error('预览凭据无效');if(this.now()>expiresAt)throw Error('预览已过期');
   const p=this.preview(input);if(p.contentHash!==previewHash)throw Error('预览内容已变化');const payload={version:1,revision:1,account:p.account,previewHash,requestId,requestHash,actor,createdAt:new Date(this.now()).toISOString()},row={...payload,contentHash:digest(payload)};this.state.set(key(normalized.accountId),row);this.state.appendAudit({id:randomUUID(),action:'simulation-account-create',detail:JSON.stringify({accountId:normalized.accountId,revision:1,contentHash:row.contentHash,actor}),at:row.createdAt});return structuredClone(row);
  });
 }
}
