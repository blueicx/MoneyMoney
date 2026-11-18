import {createHash} from 'node:crypto';
import {verifyEvidenceSnapshotHash,type EvidenceSnapshot} from './decision-intelligence';
import {createEvidenceRef} from './evidence-contract';

type Ref={id:string;hash:string};
export type OnchainObservationInput={chain:'bitcoin'|'ethereum';address:string;contract?:string;asOf:string;refs:Ref[];labels?:Ref[]};
type Deps={evidence:(id:string)=>EvidenceSnapshot|null;now?:()=>number};
const hash=(v:unknown)=>createHash('sha256').update(JSON.stringify(v,(_k,x)=>x&&typeof x==='object'&&!Array.isArray(x)?Object.fromEntries(Object.keys(x).sort().map(k=>[k,x[k]])):x)).digest('hex');
const shape=(v:any,keys:string[])=>{if(!v||typeof v!=='object'||Array.isArray(v)||Object.keys(v).some(k=>!keys.includes(k)))throw Error('链上证据字段无效');};
const time=(v:unknown):number=>{if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(v))throw Error('需要有效 UTC 时间');const n=Date.parse(v);if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,19)!==v.slice(0,19))throw Error('时间无效');return n;};
const uint=(v:unknown):string=>{if(typeof v!=='string'||!/^(?:0|[1-9]\d{0,77})$/.test(v))throw Error('原始数量、区块或日志序号必须为预算内的非负整数字符串');return v;};
export function normalizeOnchainAddress(chain:string,raw:unknown):string{
 if(typeof raw!=='string'||raw!==raw.trim())throw Error('地址格式无效');
 if(chain==='ethereum'){if(!/^0x[a-fA-F0-9]{40}$/.test(raw))throw Error('Ethereum 地址格式无效');return raw.toLowerCase();}
 if(chain!=='bitcoin')throw Error('仅支持 Bitcoin 与 Ethereum 主网');
 if(/^bc1/i.test(raw)){if(raw!==raw.toLowerCase()&&raw!==raw.toUpperCase())throw Error('Bitcoin 地址混合大小写');const address=raw.toLowerCase();if(!/^bc1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{11,87}$/.test(address))throw Error('Bitcoin 主网地址格式无效');return address;}
 if(!/^[13][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(raw))throw Error('Bitcoin 主网地址格式无效');return raw;
}
const digestId=(chain:string,v:unknown):string=>{if(typeof v!=='string'||!(chain==='bitcoin'?/^[a-f0-9]{64}$/:/^0x[a-f0-9]{64}$/).test(v))throw Error('交易或区块 Hash 无效');return v;};

/** Examines saved fragments, not a wallet balance, cryptographic chain proof or entity identity. */
export function previewOnchainObservations(input:OnchainObservationInput,deps:Deps){
 shape(input,['chain','address','contract','asOf','refs','labels']);if(Buffer.byteLength(JSON.stringify(input),'utf8')>20000)throw Error('请求超出预算');
 const address=normalizeOnchainAddress(input.chain,input.address),contract=input.contract===undefined?null:normalizeOnchainAddress('ethereum',input.contract);
 if(input.chain==='bitcoin'&&contract!==null)throw Error('Bitcoin 观察不接受 ERC-20 合约');
 const asset=input.chain==='bitcoin'?'btc':contract?'erc20':'eth',atomicUnit=asset==='btc'?'sat':asset==='eth'?'wei':'token-atomic',instrument=`crypto:${input.chain}:${address}`,asOf=time(input.asOf),now=(deps.now||Date.now)();
 if(!Number.isFinite(now)||asOf>now||!Array.isArray(input.refs)||input.refs.length>8||input.labels!==undefined&&(!Array.isArray(input.labels)||input.labels.length>8)||input.refs.length+(input.labels?.length||0)===0)throw Error('时点或引用数量无效');
 const seen=new Set<string>(),proofs:Array<{id:string;hash:string;source:EvidenceSnapshot['source'];localSavedAt:string|null;evidenceRef:ReturnType<typeof createEvidenceRef>}> = [];
 function read(ref:Ref,kind:string){shape(ref,['id','hash']);if(typeof ref.id!=='string'||!ref.id||ref.id.length>200||typeof ref.hash!=='string'||!/^[a-f0-9]{64}$/.test(ref.hash)||seen.has(ref.id))throw Error('引用无效或重复');seen.add(ref.id);const e=deps.evidence(ref.id);if(!e||Buffer.byteLength(JSON.stringify(e),'utf8')>512000||e.id!==ref.id||e.hash!==ref.hash||!verifyEvidenceSnapshotHash(e)||e.market!=='crypto'||e.instrument!==instrument||e.workspace!==kind||e.fields.kind!==kind||!['live','delayed','cached','historical'].includes(e.dataStatus)||e.fields.chain!==input.chain||normalizeOnchainAddress(input.chain,e.fields.address)!==address)throw Error('来源 Hash、地址、链或类型不可核验');if(time(e.observedAt)>time(e.fetchedAt))throw Error('观察时间晚于保存或抓取时间');if(time(e.fetchedAt)>asOf||time(e.observedAt)>asOf)throw Error('引用在研究时点尚不可用');
  const evidenceRef=createEvidenceRef({market:'crypto',instrument,kind,source:e.source.name,publishedAt:e.fields.publishedAt==null?null:String(e.fields.publishedAt),observedAt:e.observedAt,fetchedAt:e.fields.captureBasis==='manual-save-time'?null:e.fetchedAt,contentHash:e.hash,coverage:'partial',unknownReason:'来源与时间仍为声明，未验证区块包含性或完整历史；本机保存时间不证明来源抓取时间。'});proofs.push({id:e.id,hash:e.hash,source:structuredClone(e.source),localSavedAt:e.fields.captureBasis==='manual-save-time'?e.fetchedAt:null,evidenceRef});return e;
 }
 let work=0;const copies=new Map<string,{row:any;digest:string;refs:Ref[]}>(),conflicts=new Set<string>(),decimalValues=new Set<number>();
 for(const ref of input.refs){const e=read(ref,'onchain-observation'),f=e.fields;shape(f,['kind','chain','address','asset','atomicUnit','contract','decimals','transactions','publishedAt','captureBasis']);if(f.asset!==asset||f.atomicUnit!==atomicUnit||asset==='erc20'&&normalizeOnchainAddress('ethereum',f.contract)!==contract||asset!=='erc20'&&f.contract!=null)throw Error('合约、资产类型或原始单位与选择不一致');
  if(asset==='erc20'&&f.decimals!==undefined){if(typeof f.decimals!=='number'||!Number.isInteger(f.decimals)||f.decimals<0||f.decimals>255)throw Error('代币小数声明无效');decimalValues.add(f.decimals);}
  if(!Array.isArray(f.transactions)||f.transactions.length>200)throw Error('交易列表超出预算');
  for(const tx of f.transactions as any[]){if(++work>2000)throw Error('交易及输入输出超出预算');shape(tx,asset==='btc'?['txid','confirmed','blockHeight','blockHash','blockTime','vin','vout']:['txid','confirmed','blockHeight','blockHash','blockTime','from','to','value','execution',...(asset==='erc20'?['contract','logIndex']:[])]);
   const txid=digestId(input.chain,tx.txid),height=tx.blockHeight==null?null:uint(tx.blockHeight),blockHash=tx.blockHash==null?null:digestId(input.chain,tx.blockHash),blockTime=tx.blockTime==null?null:new Date(time(tx.blockTime)).toISOString();
   if(tx.confirmed!==true&&tx.confirmed!==false&&tx.confirmed!=null)throw Error('确认状态无效');if(tx.confirmed===false&&(height!==null||blockHash!==null||blockTime!==null))throw Error('未确认状态与区块证据冲突');if(blockTime&&(time(blockTime)>asOf||time(blockTime)>time(e.observedAt)))throw Error('区块时间来自未来');
   const confirmation=tx.confirmed===true&&height!==null&&blockHash!==null?'reported_confirmed':tx.confirmed===false?'reported_unconfirmed':'unknown';let received=0n,spent=0n,complete=true,matched=false;let details:any;
   if(asset==='btc'){
    if(!Array.isArray(tx.vin)||!Array.isArray(tx.vout)||tx.vin.length>200||tx.vout.length>200||(work+=tx.vin.length+tx.vout.length)>2000)throw Error('输入输出超过预算');if(!tx.vin.length||!tx.vout.length)complete=false;
    const readAmount=(raw:any)=>{if(raw==null){complete=false;return {address:null,value:null};}shape(raw,['address','value']);const participant=raw.address==null?null:normalizeOnchainAddress('bitcoin',raw.address),value=raw.value==null?null:uint(raw.value);if(participant===null||value===null)complete=false;return {address:participant,value};};
    const vin=tx.vin.map((v:any)=>{shape(v,['coinbase','prevout']);if(v.coinbase===true){if(v.prevout!=null)throw Error('coinbase 与前序输出冲突');return {coinbase:true,address:null,value:'0'};}if(v.coinbase!==undefined&&v.coinbase!==false)throw Error('coinbase 声明无效');const raw=readAmount(v.prevout);if(raw.address===address){matched=true;if(raw.value!==null)spent+=BigInt(raw.value);}return {coinbase:false,...raw};}),vout=tx.vout.map((v:any)=>{const raw=readAmount(v);if(raw.address===address){matched=true;if(raw.value!==null)received+=BigInt(raw.value);}return raw;});details={vin,vout};
   }else{
    const from=normalizeOnchainAddress('ethereum',tx.from),to=tx.to==null?null:normalizeOnchainAddress('ethereum',tx.to),value=uint(tx.value);matched=from===address||to===address;if(!matched)throw Error('交易与所选地址无交集');if(!['success','failed','unknown'].includes(tx.execution))throw Error('执行状态必须明确声明或未知');
    if(asset==='erc20'&&normalizeOnchainAddress('ethereum',tx.contract)!==contract)throw Error('转账合约与选择不一致');
    if(tx.execution==='unknown'||confirmation!=='reported_confirmed')complete=false;
    else if(tx.execution==='success'){if(from===address)spent=BigInt(value);if(to===address)received=BigInt(value);if(to===null)complete=false;}
    details={from,to,value,execution:tx.execution,...(asset==='erc20'?{contract,logIndex:uint(tx.logIndex)}:{})};
   }
   if(complete&&!matched)throw Error('交易与所选地址无交集');
   const logIndex=asset==='erc20'?uint(tx.logIndex):null,key=txid+(logIndex===null?'':':'+logIndex),row={key,txid,logIndex,confirmation,blockHeight:height,blockHash,blockTime,...details,receivedKnownAtomic:String(received),spentKnownAtomic:String(spent),observedValueNetAtomic:complete?String(received-spent):null,valueCoverage:complete?'known_fields':'partial'},digest=hash(row),previous=copies.get(key);
   if(previous){previous.refs.push(ref);if(previous.digest!==digest)conflicts.add(key);}else copies.set(key,{row,digest,refs:[ref]});
  }
 }
 const labels=(input.labels||[]).map(ref=>{const e=read(ref,'onchain-address-label'),f=e.fields;shape(f,['kind','chain','address','label','confidence','publishedAt','captureBasis']);if(typeof f.label!=='string'||!f.label.trim()||f.label.length>500||!['low','medium','high','unknown'].includes(String(f.confidence)))throw Error('标签声明无效');return {label:f.label,confidence:f.confidence,basis:'source_declaration',identityVerified:false,source:structuredClone(e.source),id:e.id,hash:e.hash};});
 const transactions=[...copies].filter(([id])=>!conflicts.has(id)).map(([,item])=>({...item.row,evidenceRefs:item.refs}));let received=0n,spent=0n,netKnown=transactions.length>0&&!conflicts.size;
 for(const row of transactions){if(row.confirmation!=='reported_confirmed'){netKnown=false;continue;}received+=BigInt(row.receivedKnownAtomic);spent+=BigInt(row.spentKnownAtomic);if(row.valueCoverage!=='known_fields')netKnown=false;}
 const decimals=asset==='btc'?8:asset==='eth'?18:decimalValues.size===1?[...decimalValues][0]:null;
 const body={version:1,kind:'onchain-observation-review',chain:input.chain,address,contract,asset,atomicUnit,decimals,decimalsBasis:asset==='erc20'?(decimals===null?'unknown_or_conflicting':'source_declaration'):'network_unit',asOf:input.asOf,addressValidation:{format:'checked',checksum:'unknown'},coverage:'partial',historicalAvailability:'declared_timestamps',transactions,conflicts:[...conflicts].map(key=>({key,evidenceRefs:copies.get(key)!.refs,reason:'相同交易或日志有冲突内容，已排除，需复查。'})),labels,proofs,evidenceRefs:proofs.map(p=>p.evidenceRef),totals:{scope:'reported_confirmed_fragment_only',receivedKnownAtomic:String(received),spentKnownAtomic:String(spent),observedValueNetAtomic:netKnown?String(received-spent):null,feeTreatment:asset==='btc'?'prevout_output_difference_fees_not_allocated':'gas_and_internal_transfers_excluded'},balance:null,fees:null,identityInferenceEnabled:false,executionEnabled:false,orderChanges:0,reason:'只审查明确选择的已保存交易片段。确认、执行、标签和时间均为来源声明；Hash 不证明区块包含性、真实身份或完整历史。未确认、缺失或冲突保留未知；已知字段小计不是地址余额、实际收益或完整资金流，费用未独立归因；Ethereum 仅计算转账 value，不包含 gas 或内部交易。地址只检查格式，校验和未核验。'};
 return {...body,contentHash:hash(body)};
}
