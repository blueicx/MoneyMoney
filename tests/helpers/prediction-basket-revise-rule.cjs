const path=require('node:path');
const root=process.env.MM_ACCEPTANCE_ROOT,{stateStore}=require(path.join(root,'dist/storage/sqlite-state')),{PredictionSettlementRepository,normalizeSettlementEvidence}=require(path.join(root,'dist/features/prediction-settlement'));
new PredictionSettlementRepository(stateStore).save(normalizeSettlementEvidence({platform:'Kalshi',marketId:'BASKET-A',capturedAt:new Date().toISOString(),payload:{status:'open',rules_primary:'Isolated changed fixture rule A'}}));
stateStore.close();
