// Preloaded only in the offline resource fixture process.
const { unifiedInstrumentService } = require('../../dist/features/unified-instruments');
const insider = require('../../dist/features/insider-transactions');
unifiedInstrumentService.timeline = async instrument => ({
  instrument, generatedAt: new Date().toISOString(), sourceStatus: { news: 'ok', events: 'empty', filings: 'empty' },
  items: [{ type: 'news', title: 'Offline news', at: '2026-03-01T00:00:00Z', publishedAt: '2026-03-01T00:00:00Z', source: 'fixture' }]
});
let recovered = false;
insider.getInsiderRadar = async (_, signal) => {
  if (recovered) return { transactions: [], dataStatus: 'empty', updatedAt: new Date().toISOString() };
  return new Promise((_, reject) => signal.addEventListener('abort', () => {
    recovered = true;
    reject(signal.reason);
  }, { once: true }));
};
