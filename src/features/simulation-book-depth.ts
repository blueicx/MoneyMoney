import {createHash} from 'node:crypto';
import {verifyEvidenceSnapshotHash,type EvidenceSnapshot} from './decision-intelligence';
import {parseEvidenceTimestamp} from '../utils/evidence-time';

type Input={evidenceId:string;market:'stocks'|'crypto';instrument:string;currency:string;side:'buy'|'sell';quantity:number;asOf:string};
type Dependencies={load:(id:string)=>EvidenceSnapshot|null;resolve:(market:'stocks'|'crypto',instrument:string)=>{id:string;symbol:string;venue?:string}|null;now?:()=>number};
const SCALE=100000000n;
const units=(value:unknown)=>{if(typeof value!=='number'||!Number.isFinite(value)||value<=0||value>1e9||Number(value.toFixed(8))!==value)throw Error('盘口价格或数量必须为最多八位小数的正数');const [whole,fraction]=value.toFixed(8).split('.');return BigInt(whole)*SCALE+BigInt(fraction);};
const decimal=(value:bigint)=>{const fraction=(value%SCALE).toString().padStart(8,'0').replace(/0+$/,'');return (value/SCALE).toString()+(fraction?'.'+fraction:'');};
const canonical=(x:any):string=>Array.isArray(x)?`[${x.map(canonical).join(',')}]`:x&&typeof x==='object'?`{${Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${canonical(v)}`).join(',')}}`:JSON.stringify(x);
const hash=(x:unknown)=>createHash('sha256').update(canonical(JSON.parse(JSON.stringify(x)))).digest('hex');

/** Read saved book evidence only. Its source and timestamps are declarations, not verified trades. */
export function previewSavedBookDepth(input:Input,deps:Dependencies){
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['evidenceId','market','instrument','currency','side','quantity','asOf'].includes(k))||typeof input.evidenceId!=='string'||!input.evidenceId||input.evidenceId.length>200||!['stocks','crypto'].includes(input.market)||typeof input.instrument!=='string'||typeof input.currency!=='string'||!/^[A-Z]{3,8}$/.test(input.currency)||!['buy','sell'].includes(input.side)||typeof input.quantity!=='number'||input.quantity>1e6)throw Error('盘口预览字段无效');
 const requested=units(input.quantity),at=parseEvidenceTimestamp(input.asOf),now=(deps.now||Date.now)();if(!Number.isFinite(at)||!Number.isFinite(now)||at>now)throw Error('回放时间无效或位于未来');const identity=deps.resolve(input.market,input.instrument),evidence=deps.load(input.evidenceId);
 if(!identity||identity.id!==input.instrument||!evidence||evidence.id!==input.evidenceId||evidence.market!==input.market||evidence.instrument!==input.instrument||!verifyEvidenceSnapshotHash(evidence))throw Error('标的或保存证据 Hash 不可核验');
 if(!['live','delayed','cached','historical'].includes(evidence.dataStatus))throw Error('盘口证据状态不可用');const observed=parseEvidenceTimestamp(evidence.observedAt),fetched=parseEvidenceTimestamp(evidence.fetchedAt);if(!Number.isFinite(observed)||!Number.isFinite(fetched)||observed>fetched||fetched>at||at-observed>60000||at-fetched>60000)throw Error('盘口来源时间或抓取时间与所选时点不一致或超过60秒');
 const fields=evidence.fields;if(fields.currency!==input.currency||fields.quantityUnit!=='base'||!Array.isArray(fields.bids)||!Array.isArray(fields.asks)||!fields.bids.length||!fields.asks.length||fields.bids.length>100||fields.asks.length>100)throw Error('盘口币种、基础资产单位或档位证据缺失');
 const levels=(rows:unknown[],direction:1|-1)=>{let previous:bigint|null=null;return rows.map(row=>{if(!Array.isArray(row)||row.length!==2)throw Error('盘口档位格式无效');const price=units(row[0]),quantity=units(row[1]);if(previous!==null&&(direction===1?price<=previous:price>=previous))throw Error('盘口档位顺序无效');previous=price;return {price,quantity};});};
 const bids=levels(fields.bids,-1),asks=levels(fields.asks,1);if(bids[0].price>=asks[0].price)throw Error('盘口买卖价交叉或相等');let remaining=requested,gross=0n;const fills:Array<{price:string;quantity:string;amount:string}>=[];
 for(const row of input.side==='buy'?asks:bids){if(!remaining)break;const quantity=row.quantity<remaining?row.quantity:remaining,raw=row.price*quantity,amount=input.side==='buy'?(raw+SCALE-1n)/SCALE:raw/SCALE;gross+=amount;remaining-=quantity;fills.push({price:decimal(row.price),quantity:decimal(quantity),amount:decimal(amount)});}
 const body={version:1,modelVersion:'saved-book-depth-v1',market:input.market,instrument:input.instrument,currency:input.currency,side:input.side,asOf:new Date(at).toISOString(),quantityRequested:decimal(requested),filledQuantity:decimal(requested-remaining),remainingQuantity:decimal(remaining),grossAmount:decimal(gross),coverage:remaining?'partial':'complete',fills,evidence:{id:evidence.id,hash:evidence.hash,source:evidence.source.name,sourceId:evidence.source.id,observedAt:evidence.observedAt,fetchedAt:evidence.fetchedAt,dataStatus:evidence.dataStatus},fees:null,executionEnabled:false,orderChanges:0,reason:'仅依据用户保存的盘口档位和声明时间进行理论容量估算；来源真实性、排队位置、撤单、补单、费用与实际成交均未证明。未覆盖数量不外推。'};
 return {...body,contentHash:hash(body)};
}
