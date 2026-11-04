type Frame={time:number;price:number;volume:number};
type Input={side:'buy'|'sell';orderType:'market'|'limit';quantity:number;limitPrice:number|null;submittedAt:number;latencyMs:number;expiresAt:number;evaluateUntil:number;cancelRequestedAt:number|null;cancelLatencyMs:number;feeBps:number;participationPct:number;initialCash:number;initialPosition:number;frames:Frame[]};
const finite=(value:unknown,min:number,max:number):value is number=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
const time=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=8e15;
const SCALE=100000000n,FEE_DENOM=10000n*SCALE;
const units=(value:number,label:string)=>{if(!Number.isFinite(value)||Number(value.toFixed(8))!==value)throw Error(`${label}超过八位小数精度`);const [whole,fraction='']=value.toFixed(8).split('.');return BigInt(whole)*SCALE+BigInt(fraction);};
const decimal=(value:bigint)=>{const whole=value/SCALE,fraction=(value%SCALE).toString().padStart(8,'0').replace(/0+$/,'');return whole.toString()+(fraction?'.'+fraction:'');};

/** Pure theoretical replay; inputs must be resolved and verified by the calling service. */
export function simulateOrder(input:Input){
 const keys=['side','orderType','quantity','limitPrice','submittedAt','latencyMs','expiresAt','evaluateUntil','cancelRequestedAt','cancelLatencyMs','feeBps','participationPct','initialCash','initialPosition','frames'];
 if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(key=>!keys.includes(key)))throw Error('模拟订单字段无效');
 if(!['buy','sell'].includes(input.side)||!['market','limit'].includes(input.orderType)||!finite(input.quantity,0.00000001,1e6)||input.orderType==='limit'&&!finite(input.limitPrice,0.000001,1e9)||input.orderType==='market'&&input.limitPrice!==null)throw Error('方向、订单类型、数量或限价无效');
 if(!time(input.submittedAt)||!time(input.expiresAt)||!time(input.evaluateUntil)||input.evaluateUntil<input.submittedAt||input.expiresAt<=input.submittedAt||!finite(input.latencyMs,0,86400000)||!Number.isSafeInteger(input.latencyMs)||!finite(input.cancelLatencyMs,0,86400000)||!Number.isSafeInteger(input.cancelLatencyMs)||input.cancelRequestedAt!==null&&(!time(input.cancelRequestedAt)||input.cancelRequestedAt<input.submittedAt))throw Error('提交、延迟、撤单或有效期无效');
 if(!finite(input.feeBps,0,10000)||!finite(input.participationPct,0,100)||!finite(input.initialCash,0,1e12)||!finite(input.initialPosition,0,1e9)||!Array.isArray(input.frames)||input.frames.length>200)throw Error('费用、资金、持仓或参考序列无效');
 for(const [index,frame] of input.frames.entries())if(!frame||Object.keys(frame).some(key=>!['time','price','volume'].includes(key))||!time(frame.time)||frame.time>input.evaluateUntil||index>0&&frame.time<=input.frames[index-1].time||!finite(frame.price,0.000001,1e9)||!finite(frame.volume,0,1e9))throw Error('参考序列时间、价格或成交量无效');
 const feeRate=units(input.feeBps,'费用'),participation=units(input.participationPct,'参与比例'),orderQuantity=units(input.quantity,'数量'),initialPosition=units(input.initialPosition,'持仓');units(input.initialCash,'资金');for(const frame of input.frames){units(frame.price,'价格');units(frame.volume,'成交量');}
 const acceptedAt=input.submittedAt+input.latencyMs,cancelEffectiveAt=input.cancelRequestedAt===null?null:input.cancelRequestedAt+input.cancelLatencyMs;if(!time(acceptedAt)||cancelEffectiveAt!==null&&!time(cancelEffectiveAt))throw Error('模拟时间超出范围');
 let cash=units(input.initialCash,'资金'),position=initialPosition,remaining=orderQuantity,status:'pending'|'partial'|'filled'|'cancelled'|'expired'|'rejected'='pending',terminalReason:string|null=null;const fills:Array<{time:number;price:number;quantity:number;fee:string}>=[];
 for(const frame of input.frames){
  if(frame.time<input.submittedAt)continue;
  if(frame.time>=input.expiresAt&&(cancelEffectiveAt===null||input.expiresAt<=cancelEffectiveAt)){status='expired';break;}
  if(cancelEffectiveAt!==null&&frame.time>=cancelEffectiveAt){status='cancelled';break;}
  if(frame.time<acceptedAt)continue;
  if(input.orderType==='limit'&&(input.side==='buy'?frame.price>input.limitPrice!:frame.price<input.limitPrice!))continue;
  const available=units(frame.volume,'成交量')*participation/(100n*SCALE),capacity=remaining<available?remaining:available;if(capacity<=0n)continue;
  const price=units(frame.price,'价格'),cost=(quantity:bigint)=>{const raw=price*quantity,amount=input.side==='buy'?(raw+SCALE-1n)/SCALE:raw/SCALE,fee=(amount*feeRate+FEE_DENOM-1n)/FEE_DENOM;return {amount,fee,total:amount+fee};};let maxAffordable=position;
  if(input.side==='buy'){let low=0n,high=capacity;while(low<high){const middle=(low+high+1n)/2n;if(cost(middle).total<=cash)low=middle;else high=middle-1n;}maxAffordable=low;}
  const quantity=capacity<maxAffordable?capacity:maxAffordable;
  if(quantity>0n){const {amount,fee}=cost(quantity);cash+=input.side==='buy'?-amount-fee:amount-fee;position+=input.side==='buy'?quantity:-quantity;remaining-=quantity;fills.push({time:frame.time,price:frame.price,quantity:Number(decimal(quantity)),fee:decimal(fee)});}
  if(remaining===0n){status='filled';break;}
  if(quantity<capacity){status='rejected';terminalReason=input.side==='buy'?'模拟资金不足':'模拟持仓不足';break;}
  status='partial';
 }
 if(status==='pending'||status==='partial'){if(input.expiresAt<=input.evaluateUntil&&(cancelEffectiveAt===null||input.expiresAt<=cancelEffectiveAt))status='expired';else if(cancelEffectiveAt!==null&&cancelEffectiveAt<=input.evaluateUntil)status='cancelled';}
 const numeric=(value:bigint)=>{const result=Number(decimal(value));if(units(result,'结果')!==value)throw Error('数量结果超出可表示精度');return result;};
 return {version:1,modelVersion:'assumed-volume-replay-v2',status,terminalReason,acceptedAt,cancelEffectiveAt,evaluateUntil:input.evaluateUntil,filledQuantity:numeric(orderQuantity-remaining),remainingQuantity:numeric(remaining),finalCash:decimal(cash),finalPosition:numeric(position),fills,executionEnabled:false,orderChanges:0,reason:'仅按用户设定的延迟、费用和成交量参与比例进行理论回放；数量和金额最多八位小数，买入金额及费用向上、卖出金额向下取整；历史价格和成交量不是盘口深度、排队位置或真实成交证据。'};
}
