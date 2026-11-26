const test = require('node:test'), assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
require('ts-node/register/transpile-only');
const { buildSavedSignalBoard } = require('../src/features/saved-signal-board');
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const at = Date.parse('2026-11-26T15:00:00Z'), market = 'stocks', instrument = 'stock:us:AAPL', timeframe = '5m';
const date = n => new Date(n).toISOString();
const scope = { market, instrument, timeframe };
function fixture() {
 const snapshots = new Map(), scopes = [];
 function add(name, action, savedAt = at - 50, changes = {}) {
  const strategyId = name, strategyHash = hash(name), observationId = 'forward_' + hash(name), pipelineId = 'pipeline_' + hash(name);
  const training = { id: 'training-' + name, hash: hash('train-' + name) };
  const capture = { id: 'capture-' + name, hash: hash('capture-' + name) };
  const base = { ...scope, observationId, strategyId, strategyHash, signalId: 'rf_signal_' + hash(name),
   snapshot: capture, source: 'test', action, barTime: savedAt - 300001, savedAt, ...changes };
  const proof = { ...base, contentHash: hash(base) };
  snapshots.set(training.id, { ...scope, id: training.id, contentHash: training.hash, createdAt: date(at-200), asOf: date(at-200), source:'test' });
  snapshots.set(capture.id, { ...scope, id: capture.id, contentHash: capture.hash, createdAt: date(savedAt-1), asOf: date(savedAt-1), source:'test' });
  scopes.push({ ...scope, pipelineId, manifestHash: hash(pipelineId), observationId, strategyId, strategyHash, confirmedAt: at-100, stoppedAt: null, training, folds: [0] });
  return { proof, enrollment: scopes.at(-1) };
 }
 const receipts = new Map();
 const deps = { enrollments: () => ({items:scopes, unknown:0}), captures: id => receipts.get(id), snapshot: id => snapshots.get(id) };
 const read = (asOf = at) => buildSavedSignalBoard({ ...scope, asOf: date(asOf) }, deps, at);
 function save(item) { receipts.set(item.proof.observationId, { proofs: [item.proof], legacyCount: 0 }); }
 return { add, save, read, receipts, snapshots, scopes, deps };
}
test('counts only signals saved after strategy confirmation and as of the cutoff; sell denotes exit', () => {
 const f=fixture();
 const a=f.add('buyer','BUY'), b=f.add('seller','SELL'), older=f.add('pre-confirmation','BUY',at-101), later=f.add('later','SELL',at-10);
 for(const item of [a,b,older,later]) f.save(item);
 const early=f.read(at-25);
 assert.equal(early.strategies.length,2);
 assert.deepEqual(early.summary,{entries:1,exits:1,agreement:'mixed'});
 assert.equal(early.coverage.pending,1);
 assert.equal(early.coverage.unknown,1);
 b.enrollment.stoppedAt=at-5;
 const current=f.read();
 assert.equal(current.strategies.some(row=>row.strategyId==='seller'),false);
 assert.equal(f.read(at-25).strategies.some(row=>row.strategyId==='seller'),true);
 assert.match(early.contentHash,/^[a-f0-9]{64}$/);
});
test('missing or altered proofs stay unknown, without falling back to a mutable signal or an earlier receipt', () => {
 const f=fixture(), a=f.add('buyer','BUY'), b=f.add('seller','SELL');
 f.save(a); f.save(b);
 f.receipts.set(a.proof.observationId,{proofs:[a.proof,{...a.proof,savedAt:at-1,action:'SELL'}],legacyCount:0});
 f.snapshots.delete(b.proof.snapshot.id);
 const result=f.read();
 assert.equal(result.strategies.length,0);
 assert.equal(result.coverage.unknown,2);
 assert.equal(result.status,'unknown');
 assert.equal(result.modelCalls,0);
 assert.equal(result.ordersCreated,0);
});
test('separates missing legacy evidence, aging signals, and repeated enrollment of the same strategy', () => {
 const f=fixture(), a=f.add('buyer','BUY');
 f.save(a);
 a.enrollment.confirmedAt=at-8*86400000;
 a.proof.savedAt=at-7*86400000-1; a.proof.barTime=a.proof.savedAt-300001;
 const {contentHash:oldHash,...base}=a.proof;a.proof.contentHash=hash(base);
 for(const ref of [a.enrollment.training,a.proof.snapshot]) Object.assign(f.snapshots.get(ref.id),{asOf:date(at-9*86400000),createdAt:date(at-9*86400000)});
 Object.assign(f.snapshots.get(a.proof.snapshot.id),{asOf:date(a.proof.savedAt-1),createdAt:date(a.proof.savedAt-1)});
 const legacy=f.add('legacy','SELL');
 f.receipts.set(legacy.proof.observationId,{proofs:[],legacyCount:1});
 assert.equal(f.read().strategies[0].stale,true);
 assert.deepEqual(f.read().summary,{entries:0,exits:0,agreement:'none'});
 assert.equal(f.read().coverage.unknown,1);
 assert.throws(()=>buildSavedSignalBoard({...scope,market:'crypto',asOf:date(at)}, {}, at),/股票/);
 assert.throws(()=>buildSavedSignalBoard({...scope,asOf:date(at+1)}, {}, at),/时点/);
});


test('deduplicates strategy enrollment and bounds file verification with explicit partial coverage', () => {
 const f=fixture();
 for(let i=0;i<6;i++)f.save(f.add('strategy-'+i,'BUY',at-50+i));
 f.scopes.push({...f.scopes.at(-1),pipelineId:'pipeline_'+hash('duplicate')});
 let reads=0;
 const original=f.deps.snapshot;
 f.deps.snapshot=id=>{reads++;return original(id)};
 const result=f.read();
 assert.equal(reads,8);
 assert.equal(result.strategies.length,4);
 assert.equal(new Set(result.strategies.map(row=>row.strategyId)).size,4);
 assert.equal(result.status,'partial');
 assert.equal(result.coverage.snapshotBudgetExceeded,true);
 assert.equal(result.coverage.unknown,2);
});
