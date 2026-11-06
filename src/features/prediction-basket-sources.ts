import {verifyPredictionBasketRuleEvidence} from './prediction-basket-scenarios';
import {parseEvidenceTimestamp} from '../utils/evidence-time';
import type {SettlementEvidence} from './prediction-settlement';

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
