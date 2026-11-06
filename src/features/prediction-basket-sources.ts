import {verifyPredictionBasketRuleEvidence} from './prediction-basket-scenarios';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import type {SettlementEvidence} from './prediction-settlement';

/** Only offer rules from unchanged relations; inconsistent records must be reviewed. */
export function availableBasketRules(rows:Array<{ruleStatus:string;record:{left:{instrument:string;ruleHash:string|null};right:{instrument:string;ruleHash:string|null}}}>) {
 const hashes=new Map<string,Set<string>>();for(const row of rows){if(row.ruleStatus!=='unchanged')continue;for(const side of [row.record.left,row.record.right]){if(!side||typeof side.instrument!=='string'||!/^prediction:(kalshi|polymarket):[^\s:]+$/.test(side.instrument)||typeof side.ruleHash!=='string'||!/^[a-f0-9]{64}$/.test(side.ruleHash))continue;const set=hashes.get(side.instrument)||new Set<string>();set.add(side.ruleHash);hashes.set(side.instrument,set);}}
 return [...hashes].filter(([,set])=>set.size===1).map(([instrument,set])=>({instrument,ruleHash:[...set][0]}));
}

/** Resolve only a verified saved relation with both its pinned and latest rule evidence. */
export function resolveBasketRelationship(id:string,deps:{list:()=>any[];history:(instrument:string)=>SettlementEvidence[];now:()=>number}){
 const now=deps.now(),item=deps.list().find(row=>row?.record?.id===id),r=item?.record,attested=parseEvidenceTimestamp(r?.attestedAt);
 if(!r||item.ruleStatus!=='unchanged'||!Number.isFinite(now)||!Number.isFinite(attested)||attested>now)return null;
 for(const side of [r.left,r.right]){
  if(!side||typeof side.instrument!=='string'||typeof side.evidenceRef!=='string')return null;
  const history=deps.history(side.instrument);if(!Array.isArray(history)||!history.length)return null;
  const pinned=history.find(row=>row.evidenceHash===side.evidenceRef),latest=history.at(-1)!;
  if(!verifyPredictionBasketRuleEvidence(pinned||null,side.instrument,side.ruleHash,attested,side.evidenceRef)||!verifyPredictionBasketRuleEvidence(latest,side.instrument,side.ruleHash,now))return null;
 }
 return item;
}
