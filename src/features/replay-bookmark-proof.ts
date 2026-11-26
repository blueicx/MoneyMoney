import type {MarketReplayStore} from './market-replay';
import type {MarketId} from './research-contracts';

type ReplayView=ReturnType<MarketReplayStore['view']>;
type Scope=Pick<ReplayView,'id'|'market'|'instrument'|'asOf'|'availability'|'manifestHash'|'status'|'frames'>;
export type ReplayBookmarkTarget={market:MarketId;instrument:string;replayId:string;frameId:string};
const hex=/^[a-f0-9]{64}$/;

/** The replay store supplies only already revealed frames from a verified manifest. */
export function pinReplayFrame(replay:Scope,target:ReplayBookmarkTarget){
 if(replay.id!==target.replayId||replay.market!==target.market||replay.instrument!==target.instrument||
   replay.status==='preview'||!hex.test(replay.manifestHash)||!['observed','published'].includes(replay.availability)){
  throw Error('回放身份、市场或清单不可核验');
 }
 const matches=replay.frames.filter(row=>row.id===target.frameId);
 const frame=matches[0], cutoff=Date.parse(replay.asOf);
 if(matches.length!==1||!frame||!hex.test(frame.contentHash)||
   ![Date.parse(frame.observedAt),Date.parse(frame.publishedAt)].every(at=>Number.isFinite(at)&&at<=cutoff)){
  throw Error('固定帧尚未揭示、超出原回放的时点或不可核验');
 }
 return {schemaVersion:1 as const,market:target.market,instrument:target.instrument,replayId:target.replayId,frameId:target.frameId,
  manifestHash:replay.manifestHash,frameHash:frame.contentHash,observedAt:frame.observedAt,publishedAt:frame.publishedAt,
  source:frame.source,asOf:replay.asOf,availability:replay.availability};
}

export type ReplayFramePin=ReturnType<typeof pinReplayFrame>;
export function resolvePinnedReplayFrame(replay:Scope|null,pin:ReplayFramePin){
 const unavailable={status:'needs_review' as const,frame:null,reason:'原回放或固定帧当前不可核验，未切换到其他帧。'};
 if(!replay||pin.schemaVersion!==1)return unavailable;
 try {
  const current=pinReplayFrame(replay,pin);
  if((Object.keys(current) as (keyof ReplayFramePin)[]).some(key=>current[key]!==pin[key]))return unavailable;
  return {status:'available' as const,frame:replay.frames.find(item=>item.id===pin.frameId)!,
   reason:'只读取原回放固定帧；保留原可用性口径。'};
 }catch{return unavailable;}
}
