import {createHash} from 'node:crypto';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import type {previewSavedBookDepth} from './simulation-book-depth';

type Book=ReturnType<typeof previewSavedBookDepth>;
type Hold={market:string;instrument:string;currency:string;side:'buy'|'sell';quantity:string;limitPrice:string;asOf:string;expiresAt:string};
const SCALE=100000000n, FEE_DENOM=10000n*SCALE;
const stable=(x:any):string=>Array.isArray(x)?`[${x.map(stable).join(',')}]`:x&&typeof x==='object'?`{${Object.entries(x).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${JSON.stringify(k)}:${stable(v)}`).join(',')}}`:JSON.stringify(x);
const hash=(x:unknown)=>createHash('sha256').update(stable(JSON.parse(JSON.stringify(x)))).digest('hex');
const units=(v:unknown,zero=false)=>{const s=typeof v==='number'?(Number.isFinite(v)&&Number(v.toFixed(8))===v?v.toFixed(8):''):v;if(typeof s!=='string'||!/^\d{1,15}(?:\.\d{1,8})?$/.test(s))throw Error('数量、价格或费用精度无效');const [whole,fraction='']=s.split('.'),n=BigInt(whole)*SCALE+BigInt(fraction.padEnd(8,'0'));if(!zero&&n===0n)throw Error('数量或价格必须大于零');return n;};
const decimal=(v:bigint)=>{const sign=v<0n?'-':'',n=v<0n?-v:v,fraction=(n%SCALE).toString().padStart(8,'0').replace(/0+$/,'');return sign+(n/SCALE).toString()+(fraction?'.'+fraction:'');};

/** Internal pure calculation; the caller must load and verify saved evidence and enforce idempotency. */
export function calculateReservationFill({hold,book,feeBps}:{hold:Hold;book:Book;feeBps:number}){
 if(!hold||!book||!['buy','sell'].includes(hold.side)||typeof feeBps!=='number'||feeBps<0||feeBps>10000)throw Error('挂单或费用无效');
 const {contentHash,...body}=book;if(!/^[a-f0-9]{64}$/.test(contentHash)||hash(body)!==contentHash)throw Error('盘口证据 Hash 不可核验');
 if(book.market!==hold.market||book.instrument!==hold.instrument||book.currency!==hold.currency||book.side!==hold.side||book.quantityRequested!==hold.quantity||book.executionEnabled!==false||book.orderChanges!==0)throw Error('盘口与挂单身份、币种或数量不一致');
 const at=parseEvidenceTimestamp(book.asOf),start=parseEvidenceTimestamp(hold.asOf),end=parseEvidenceTimestamp(hold.expiresAt);if(!Number.isFinite(at)||!Number.isFinite(start)||!Number.isFinite(end)||at<start||at>=end)throw Error('盘口时间超出挂单有效期');
 const requested=units(hold.quantity),limit=units(hold.limitPrice),rate=units(feeBps,true);let remaining=requested,gross=0n,fees=0n;const fills:Array<{price:string;quantity:string;amount:string;fee:string}>=[];
 for(const level of book.fills){const price=units(level.price),quantity=units(level.quantity);if(quantity>remaining)throw Error('盘口证据数量无效');if(hold.side==='buy'?price>limit:price<limit)break;const raw=price*quantity,amount=hold.side==='buy'?(raw+SCALE-1n)/SCALE:raw/SCALE,fee=(amount*rate+FEE_DENOM-1n)/FEE_DENOM;remaining-=quantity;gross+=amount;fees+=fee;fills.push({price:decimal(price),quantity:decimal(quantity),amount:decimal(amount),fee:decimal(fee)});}
 const delta=hold.side==='buy'?-(gross+fees):gross-fees,remainingNominal=(remaining*limit+SCALE-1n)/SCALE,remainingFee=(remainingNominal*rate+FEE_DENOM-1n)/FEE_DENOM;
 return {version:1,filledQuantity:decimal(requested-remaining),remainingQuantity:decimal(remaining),grossAmount:decimal(gross),fees:decimal(fees),cashDelta:decimal(delta),remainingCashRequired:decimal(hold.side==='buy'?remainingNominal+remainingFee:0n),remainingQuantityReserved:decimal(hold.side==='sell'?remaining:0n),fills,bookHash:contentHash,executionEnabled:false,orderChanges:0,reason:'仅按保存盘口和限价估算；剩余现金仅含一次假设手续费，未来分笔费用、队列、撤补单及实际成交未知。'};
}
