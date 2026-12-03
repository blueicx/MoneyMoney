import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DuckDBInstance } from '@duckdb/node-api';
import { timestampMillisValue } from '@duckdb/node-api';
import { DATA_ROOT, ensureDir } from '../utils/paths';
import { MARKET_IDS, type MarketId } from '../features/research-contracts';
import { normalizeInstrumentRef, type InstrumentRef } from '../features/unified-instruments';
import { assertStorageCapacity, inspectStorageCapacity } from './capacity-budget';

export type DatasetStatus = 'staged' | 'committed' | 'rejected';
export interface DatasetManifest { id: string; dataset: string; market: MarketId; source: string; fieldVersion: string; timezone: string; adjustment: string; createdAt: string; contentHash: string; units?: Record<string,string>; }
export interface DatasetPartition { id: string; manifestId: string; path: string; dataset: string; market: MarketId; instrument: string; timeframe: string; periodStart: string; periodEnd: string; publishedAt: string; fetchedAt: string; rowCount: number; status: DatasetStatus; contentHash: string; }
export interface PointInTimeSnapshot { id: string; market: MarketId; instrument: string; dataset: string; timeframe: string; asOf: string; partitionId: string; contentHash: string; source: string | null; createdAt: string; }
export interface SnapshotAvailabilityProof {
  version: 1 | 2;
  availability: 'observed';
  snapshotId: string;
  asOf: string;
  partitions: Array<{partitionId:string;publishedAt:string;fetchedAt:string;fileHash:string}>;
  rowEvidence?: {
    rule: 'max(row-published-at,partition-fetched-at)';
    count: number;
    firstObservedAt: string | null;
    lastObservedAt: string | null;
    rowsHash: string;
  };
  contentHash: string;
}
export interface DataRevision { id: string; dataset: string; market: MarketId; instrument: string; timeframe: string; partitionId: string; publishedAt: string; contentHash: string; supersedes?: string; reason?: string; }
export interface CorporateAction { id: string; market: 'stocks'; instrument: string; kind: 'split' | 'dividend' | 'symbol-change' | 'delisting'; effectiveAt: string; paymentAt?: string; publishedAt?: string; observedAt?: string; factor?: number; currency?: string; oldSymbol?: string; newSymbol?: string; source: string; }
export interface ProviderContract { id: string; provider: string; market: MarketId; datasets: string[]; timezone: string; units: Record<string, string>; revisionPolicy: 'point-in-time' | 'latest'; }
export interface DataQualityReport { valid: boolean; rowCount: number; duplicateTimestamps: number; outOfOrderRows: number; missingFields: string[]; futureRows: number; errors: string[]; checkedAt: string; }
export interface BackfillCheckpoint { cursor?: string; rowsWritten: number; partitionsCommitted: number; }
export interface DataBackfillJob { id: string; market: MarketId; dataset: string; instrument: string; timeframe: string; from: string; to: string; status: 'queued' | 'running' | 'paused' | 'succeeded' | 'failed' | 'cancelled'; reason?: string; createdAt: string; updatedAt: string; leaseOwner?: string; leaseExpiresAt?: string; checkpoint: BackfillCheckpoint; }
export interface BarRow { timestamp: string; open: number; high: number; low: number; close: number; volume?: number; publishedAt?: string; }
export interface DataLakeDiagnostics {
  filesystem?:ReturnType<typeof inspectStorageCapacity>;
  root: string;
  generatedAt: string;
  usageBytes: number;
  quotaBytes: number;
  usagePercent: number;
  quotaState: 'ok' | 'warning' | 'blocked';
  partitionCount: number;
  stagingFileCount: number;
  byMarket: Record<MarketId, number>;
  byDataset: Record<string, number>;
  backfills: Record<DataBackfillJob['status'], number>;
}
export interface DataCoverage {
  market: MarketId; instrument: string; dataset: string; timeframe: string;
  /** Catalog counts, not a guarantee of file readability. Preserved for compatibility. */
  partitionCount: number; rowCount: number; periodStart: string; periodEnd: string; latestPublishedAt: string; status: DatasetStatus;
  availablePartitionCount?: number; availableRowCount?: number; unavailablePartitionCount?: number;
  availablePeriodStart?: string | null; availablePeriodEnd?: string | null; availableLatestPublishedAt?: string | null;
  dataStatus?: 'historical' | 'partial' | 'unavailable'; reason?: string | null;
}
export interface DataDiscrepancy { id: string; market: MarketId; instrument: string; timeframe: string; sourceA: string; sourceB: string; status: 'partial'; reason: string; evidence: Array<{ timestamp: string; closeA: number; closeB: number; differencePct: number }>; createdAt: string; }
export interface InstrumentQuarantine { market: MarketId; instrument: string; reason: string; createdAt: string; }
export interface OptionsChainSnapshotInput { market: 'options'; instrument: string; underlyingMarket: 'stocks' | 'crypto'; source: 'CBOE Delayed Quotes' | 'Deribit Public API'; fetchedAt: string; timezone?: string; mode: 'daily' | 'manual'; snapshot: Record<string, any>; }

const BAR_FIELDS = ['timestamp', 'open', 'high', 'low', 'close'] as const;
const IDENTIFIER = /^[A-Za-z0-9._:/-]+$/;

function stableJson(value: unknown): string {
  // Apply JSON semantics before canonical ordering: omit undefined object
  // fields, encode missing array entries as null, and honor Date/toJSON.
  const serialized = JSON.stringify(value);
  if (serialized === undefined) throw new Error('data lake value cannot be represented as JSON');
  const encode = (item: any): string => {
    if (Array.isArray(item)) return `[${item.map(encode).join(',')}]`;
    if (item && typeof item === 'object') return `{${Object.entries(item).sort(([left], [right]) => left.localeCompare(right)).map(([key, field]) => `${JSON.stringify(key)}:${encode(field)}`).join(',')}}`;
    return JSON.stringify(item);
  };
  return encode(JSON.parse(serialized));
}
function hash(value: unknown): string { return crypto.createHash('sha256').update(stableJson(value)).digest('hex'); }
function sqlPath(value: string): string { return value.replace(/'/g, "''"); }
function observedRowProjection(row: Record<string, unknown>): { partitionId: string; timestamp: string; publishedAt: string; observedAt: string } {
  const partitionId = String(row.__snapshotPartitionId || '');
  const timestamp = row.timestamp instanceof Date ? row.timestamp.toISOString() : new Date(String(row.timestamp || '')).toISOString();
  const publishedAt = new Date(String(row.published_at || '')).toISOString();
  const observedAt = new Date(String(row.availabilityObservedAt || '')).toISOString();
  if (!partitionId || !Number.isFinite(Date.parse(timestamp)) || !Number.isFinite(Date.parse(publishedAt))
    || !Number.isFinite(Date.parse(observedAt)) || Date.parse(observedAt) < Date.parse(publishedAt)) {
    throw new Error('observed row evidence is incomplete');
  }
  return { partitionId, timestamp, publishedAt, observedAt };
}
function observedRowsEvidence(rows: Array<Record<string, unknown>>): NonNullable<SnapshotAvailabilityProof['rowEvidence']> {
  const projections = rows.map(observedRowProjection).sort((left, right) =>
    left.timestamp.localeCompare(right.timestamp) || left.partitionId.localeCompare(right.partitionId));
  return {
    rule: 'max(row-published-at,partition-fetched-at)',
    count: projections.length,
    firstObservedAt: projections[0]?.observedAt || null,
    lastObservedAt: projections.at(-1)?.observedAt || null,
    rowsHash: hash({ version: 1, rows: projections }),
  };
}
function parseCheckpoint(value: unknown): BackfillCheckpoint {
  try {
    const parsed = typeof value === 'string' ? JSON.parse(value) : value;
    return { cursor: parsed?.cursor ? String(parsed.cursor) : undefined, rowsWritten: Number(parsed?.rowsWritten || 0), partitionsCommitted: Number(parsed?.partitionsCommitted || 0) };
  } catch { return { rowsWritten: 0, partitionsCommitted: 0 }; }
}

function validateOptionsChainIdentity(instrument: string, source: OptionsChainSnapshotInput['source'], asset: string, expiries: any[]): void {
  const monthIndex: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
  for (const expiry of expiries) {
    if (!Number.isFinite(expiry?.expiryMs)) throw new Error('option chain expiry is missing or invalid');
    const expiryDay = new Date(Number(expiry.expiryMs)).toISOString().slice(0, 10);
    for (const row of Array.isArray(expiry.rows) ? expiry.rows : []) {
      const name = String(row?.instrumentName || '').toUpperCase();
      const optionType = row?.optionType;
      const strike = Number(row?.strike);
      if (!Number.isFinite(strike) || strike <= 0 || !['call', 'put'].includes(optionType)) {
        throw new Error(`option contract identity is incomplete: ${name || '(empty)'}`);
      }
      if (source === 'CBOE Delayed Quotes') {
        const match = /^([A-Z0-9.]{1,6})(\d{6})([CP])(\d{8})$/.exec(name);
        if (!match || match[1] !== asset || match[2].slice(0, 2) !== expiryDay.slice(2, 4)
          || match[2].slice(2, 4) !== expiryDay.slice(5, 7) || match[2].slice(4, 6) !== expiryDay.slice(8, 10)
          || (match[3] === 'C' ? 'call' : 'put') !== optionType || Math.abs(Number(match[4]) / 1_000 - strike) > 0.0005) {
          throw new Error(`option contract identity does not match ${instrument}: ${name || '(empty)'}`);
        }
      } else {
        const match = /^(BTC|ETH)-(\d{1,2})(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2})-(\d+(?:\.\d+)?)-([CP])$/.exec(name);
        if (!match || match[1] !== asset || (match[6] === 'C' ? 'call' : 'put') !== optionType
          || Math.abs(Number(match[5]) - strike) > 0.0005) {
          throw new Error(`option contract identity does not match ${instrument}: ${name || '(empty)'}`);
        }
        const contractDate = new Date(Date.UTC(2000 + Number(match[4]), monthIndex[match[3]], Number(match[2])));
        const contractDay = contractDate.toISOString().slice(0, 10);
        if (contractDate.getUTCDate() !== Number(match[2]) || contractDay !== expiryDay) {
          throw new Error(`option contract expiry does not match snapshot: ${name}`);
        }
      }
    }
  }
}

function validateInstrument(market: MarketId, instrument: string): void {
  if (!instrument || !IDENTIFIER.test(instrument)) throw new Error('invalid instrument identity');
  const stock = /^[A-Z][A-Z0-9.]{0,9}$/.test(instrument);
  const crypto = /^[A-Z0-9]{2,20}(USDT|USDC|USD)$/.test(instrument.toUpperCase());
  if (market === 'stocks' && (!stock || crypto)) throw new Error('instrument does not belong to stocks market');
  if (market === 'crypto' && !crypto) throw new Error('instrument does not belong to crypto market');
  if (market === 'options' && !instrument.includes(':')) throw new Error('option instrument must include an option identity');
  if (market === 'prediction' && !instrument.includes(':')) throw new Error('prediction instrument must include a market identity');
}

function qualityReport(rows: BarRow[], now = Date.now()): DataQualityReport {
  const missingFields = new Set<string>();
  let duplicateTimestamps = 0;
  let outOfOrderRows = 0;
  let futureRows = 0;
  let invalidPrices = 0;
  let invalidVolumes = 0;
  let timezoneMissing = 0;
  let previous = -Infinity;
  const seen = new Set<number>();
  for (const row of rows) {
    for (const field of BAR_FIELDS) if (row[field] === undefined || row[field] === null || row[field] === '') missingFields.add(field);
    const timestamp = Date.parse(row.timestamp);
    if (!Number.isFinite(timestamp)) { missingFields.add('timestamp'); continue; }
    if (!/(?:Z|[+-]\d{2}:\d{2})$/i.test(row.timestamp)) timezoneMissing += 1;
    if (seen.has(timestamp)) duplicateTimestamps += 1;
    seen.add(timestamp);
    if (timestamp < previous) outOfOrderRows += 1;
    previous = timestamp;
    if (timestamp > now + 60_000) futureRows += 1;
    for (const field of ['open', 'high', 'low', 'close', 'volume'] as const) {
      if (row[field] !== undefined && !Number.isFinite(Number(row[field]))) missingFields.add(field);
    }
    if ([row.open, row.high, row.low, row.close].every(Number.isFinite) &&
        (row.open <= 0 || row.high <= 0 || row.low <= 0 || row.close <= 0 ||
         row.low > Math.min(row.open, row.close) || row.high < Math.max(row.open, row.close) || row.low > row.high)) invalidPrices += 1;
    if (row.volume !== undefined && Number.isFinite(row.volume) && row.volume < 0) invalidVolumes += 1;
  }
  const errors = [
    ...(missingFields.size ? [`missing or invalid fields: ${[...missingFields].join(', ')}`] : []),
    ...(duplicateTimestamps ? [`duplicate timestamps: ${duplicateTimestamps}`] : []),
    ...(outOfOrderRows ? [`out-of-order rows: ${outOfOrderRows}`] : []),
    ...(futureRows ? [`future rows: ${futureRows}`] : []),
    ...(invalidPrices ? [`invalid OHLC rows: ${invalidPrices}`] : []),
    ...(invalidVolumes ? [`negative volume rows: ${invalidVolumes}`] : []),
    ...(timezoneMissing ? [`timestamps missing timezone: ${timezoneMissing}`] : []),
  ];
  return { valid: rows.length > 0 && errors.length === 0, rowCount: rows.length, duplicateTimestamps, outOfOrderRows, missingFields: [...missingFields], futureRows, errors, checkedAt: new Date(now).toISOString() };
}

export class DataLakeCatalog {
  private readonly db: Database.Database;
  private readonly lakeRoot: string;

  constructor(options?: { lakeRoot?: string; databasePath?: string }) {
    this.lakeRoot = options?.lakeRoot || path.join(DATA_ROOT, 'lake');
    const databasePath = options?.databasePath || path.join(DATA_ROOT, 'moneymoney.sqlite');
    ensureDir(this.lakeRoot);
    ensureDir(path.join(this.lakeRoot, '.staging'));
    ensureDir(path.dirname(databasePath));
    this.db = new Database(databasePath);
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS dataset_manifests (id TEXT PRIMARY KEY, dataset TEXT NOT NULL, market TEXT NOT NULL, source TEXT NOT NULL, field_version TEXT NOT NULL, timezone TEXT NOT NULL, adjustment TEXT NOT NULL, created_at TEXT NOT NULL, content_hash TEXT NOT NULL, units_json TEXT);
      CREATE TABLE IF NOT EXISTS dataset_partitions (id TEXT PRIMARY KEY, manifest_id TEXT NOT NULL, path TEXT NOT NULL UNIQUE, dataset TEXT NOT NULL, market TEXT NOT NULL, instrument TEXT NOT NULL, timeframe TEXT NOT NULL, period_start TEXT NOT NULL, period_end TEXT NOT NULL, published_at TEXT NOT NULL, fetched_at TEXT NOT NULL, row_count INTEGER NOT NULL, status TEXT NOT NULL, content_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS data_quality_reports (partition_id TEXT PRIMARY KEY, report TEXT NOT NULL, checked_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS dataset_partition_files (partition_id TEXT PRIMARY KEY, file_hash TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS data_revisions (id TEXT PRIMARY KEY, dataset TEXT NOT NULL, market TEXT NOT NULL, instrument TEXT NOT NULL, timeframe TEXT NOT NULL, partition_id TEXT NOT NULL, published_at TEXT NOT NULL, content_hash TEXT NOT NULL, supersedes TEXT, reason TEXT);
      CREATE TABLE IF NOT EXISTS point_in_time_snapshots (id TEXT PRIMARY KEY, market TEXT NOT NULL, instrument TEXT NOT NULL, dataset TEXT NOT NULL, timeframe TEXT NOT NULL, as_of TEXT NOT NULL, partition_id TEXT NOT NULL, content_hash TEXT NOT NULL, source TEXT, created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshot_availability_proofs (snapshot_id TEXT PRIMARY KEY, proof_json TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS corporate_actions (id TEXT PRIMARY KEY, market TEXT NOT NULL, instrument TEXT NOT NULL, kind TEXT NOT NULL, effective_at TEXT NOT NULL, factor REAL, old_symbol TEXT, new_symbol TEXT, source TEXT NOT NULL, observed_at TEXT, currency TEXT);
      CREATE TABLE IF NOT EXISTS corporate_action_versions (sequence INTEGER PRIMARY KEY AUTOINCREMENT, action_id TEXT NOT NULL, recorded_at TEXT NOT NULL, action_json TEXT NOT NULL, content_hash TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS corporate_action_versions_cutoff ON corporate_action_versions(recorded_at, action_id);
      CREATE INDEX IF NOT EXISTS corporate_action_versions_by_action ON corporate_action_versions(action_id, sequence DESC);
      CREATE TABLE IF NOT EXISTS provider_contracts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, market TEXT NOT NULL, datasets TEXT NOT NULL, timezone TEXT NOT NULL, units TEXT NOT NULL, revision_policy TEXT NOT NULL, updated_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS instrument_registry (id TEXT PRIMARY KEY, market TEXT NOT NULL, venue TEXT NOT NULL, symbol TEXT NOT NULL, title TEXT NOT NULL, aliases TEXT NOT NULL, registered_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_instrument_registry_symbol ON instrument_registry (market, symbol);
      CREATE TABLE IF NOT EXISTS data_discrepancies (id TEXT PRIMARY KEY, market TEXT NOT NULL, instrument TEXT NOT NULL, timeframe TEXT NOT NULL, source_a TEXT NOT NULL, source_b TEXT NOT NULL, status TEXT NOT NULL, reason TEXT NOT NULL, evidence TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_data_discrepancies_scope ON data_discrepancies (market, instrument, created_at);
      CREATE TABLE IF NOT EXISTS instrument_identity_quarantine (market TEXT NOT NULL, instrument TEXT NOT NULL, reason TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (market, instrument));
      CREATE TABLE IF NOT EXISTS data_backfill_jobs (id TEXT PRIMARY KEY, market TEXT NOT NULL, dataset TEXT NOT NULL, instrument TEXT NOT NULL, timeframe TEXT NOT NULL, from_at TEXT NOT NULL, to_at TEXT NOT NULL, status TEXT NOT NULL, reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, lease_owner TEXT, lease_expires_at TEXT, checkpoint TEXT NOT NULL DEFAULT '{"rowsWritten":0,"partitionsCommitted":0}');
      CREATE TABLE IF NOT EXISTS empty_backfill_receipts_v1 (job_id TEXT PRIMARY KEY, source TEXT NOT NULL, fetched_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS options_chain_partitions (id TEXT PRIMARY KEY, market TEXT NOT NULL, instrument TEXT NOT NULL, underlying_market TEXT NOT NULL, source TEXT NOT NULL, trade_date TEXT NOT NULL, fetched_at TEXT NOT NULL, mode TEXT NOT NULL, path TEXT NOT NULL UNIQUE, content_hash TEXT NOT NULL, row_count INTEGER NOT NULL, size_bytes INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS idx_options_chain_lookup ON options_chain_partitions (market,instrument,trade_date,fetched_at);
      CREATE INDEX IF NOT EXISTS idx_dataset_partitions_lookup ON dataset_partitions (market, dataset, instrument, timeframe, published_at);
      CREATE INDEX IF NOT EXISTS idx_data_revisions_lookup ON data_revisions (market, dataset, instrument, timeframe, published_at);
      CREATE INDEX IF NOT EXISTS idx_snapshots_lookup ON point_in_time_snapshots (market, instrument, dataset, timeframe, as_of);
    `);
    this.ensureBackfillColumns();
    if (!(this.db.prepare('PRAGMA table_info(dataset_manifests)').all() as Array<{name:string}>).some(row=>row.name==='units_json')) this.db.exec('ALTER TABLE dataset_manifests ADD COLUMN units_json TEXT');
    if (!(this.db.prepare('PRAGMA table_info(corporate_actions)').all() as Array<{name:string}>).some(row=>row.name==='published_at')) this.db.exec('ALTER TABLE corporate_actions ADD COLUMN published_at TEXT');
    if (!(this.db.prepare('PRAGMA table_info(corporate_actions)').all() as Array<{name:string}>).some(row=>row.name==='observed_at')) this.db.exec('ALTER TABLE corporate_actions ADD COLUMN observed_at TEXT');
    if (!(this.db.prepare('PRAGMA table_info(corporate_actions)').all() as Array<{name:string}>).some(row=>row.name==='currency')) this.db.exec('ALTER TABLE corporate_actions ADD COLUMN currency TEXT');
    if (!(this.db.prepare('PRAGMA table_info(corporate_actions)').all() as Array<{name:string}>).some(row=>row.name==='payment_at')) this.db.exec('ALTER TABLE corporate_actions ADD COLUMN payment_at TEXT');
    this.migrateLegacyInstrumentIdentities();
  }

  private migrateLegacyInstrumentIdentities(): void {
    const rows = this.db.prepare('SELECT DISTINCT p.market, p.instrument, m.source FROM dataset_partitions p JOIN dataset_manifests m ON m.id = p.manifest_id ORDER BY p.market,p.instrument,m.source').all() as Array<{ market: MarketId; instrument: string; source: string }>;
    for (const row of rows) {
      if (!MARKET_IDS.includes(row.market) || this.resolveInstrument(row.market, row.instrument)) continue;
      const type = ({ stocks: 'stock', options: 'option', crypto: 'crypto', prediction: 'prediction' } as const)[row.market];
      const venue = row.market === 'stocks' ? 'us' : row.market === 'crypto' && /binance/i.test(row.source) ? 'binance' : '';
      if (venue) {
        try { this.registerInstrument({ type, venue, symbol: row.instrument, title: row.instrument, aliases: [] }); continue; } catch { /* keep ambiguous historical records quarantined */ }
      }
      this.db.prepare('INSERT OR IGNORE INTO instrument_identity_quarantine (market,instrument,reason,created_at) VALUES (?,?,?,?)').run(row.market, row.instrument, `旧数据缺少可确认的交易场所：${row.source}`, new Date().toISOString());
    }
  }

  listInstrumentQuarantine(market: MarketId): InstrumentQuarantine[] {
    return (this.db.prepare('SELECT market,instrument,reason,created_at AS createdAt FROM instrument_identity_quarantine WHERE market = ? ORDER BY instrument').all(market) as InstrumentQuarantine[]);
  }

  private ensureBackfillColumns(): void {
    const columns = this.db.prepare('PRAGMA table_info(data_backfill_jobs)').all() as Array<{ name: string }>;
    const names = new Set(columns.map(column => column.name));
    if (!names.has('lease_owner')) this.db.exec('ALTER TABLE data_backfill_jobs ADD COLUMN lease_owner TEXT');
    if (!names.has('lease_expires_at')) this.db.exec('ALTER TABLE data_backfill_jobs ADD COLUMN lease_expires_at TEXT');
    if (!names.has('checkpoint')) this.db.exec(`ALTER TABLE data_backfill_jobs ADD COLUMN checkpoint TEXT NOT NULL DEFAULT '{"rowsWritten":0,"partitionsCommitted":0}'`);
  }

  registerInstrument(input: Pick<InstrumentRef, 'type' | 'venue' | 'symbol'> & Partial<Pick<InstrumentRef, 'title' | 'aliases'>>): InstrumentRef {
    const ref = normalizeInstrumentRef({ ...input, title: input.title || input.symbol, aliases: input.aliases || [] });
    const market = ({ stock: 'stocks', option: 'options', crypto: 'crypto', prediction: 'prediction' } as const)[ref.type];
    validateInstrument(market, ref.symbol);
    this.db.prepare('INSERT INTO instrument_registry (id,market,venue,symbol,title,aliases,registered_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title, aliases=excluded.aliases')
      .run(ref.id, market, ref.venue, ref.symbol, ref.title, JSON.stringify(ref.aliases), new Date().toISOString());
    this.db.prepare('DELETE FROM instrument_identity_quarantine WHERE market = ? AND instrument = ?').run(market, ref.symbol);
    return ref;
  }

  resolveInstrument(market: MarketId | undefined, query: string): InstrumentRef | null {
    if (!market) throw new Error('market is required to resolve an instrument');
    const value = String(query || '').trim().toUpperCase();
    const lookup = this.db.prepare('SELECT id,market,venue,symbol,title,aliases FROM instrument_registry WHERE market = ? AND (UPPER(id) = ? OR UPPER(symbol) = ? OR EXISTS (SELECT 1 FROM json_each(instrument_registry.aliases) WHERE UPPER(value) = ?)) ORDER BY id');
    let rows = lookup.all(market, value, value, value) as Array<Record<string, string>>;
    // Explicit legacy US chart IDs and known provider suffixes refer to an
    // already registered US security. Exact identities win; never infer a
    // crypto/options identity or collapse different venues by bare ticker.
    if (!rows.length && market === 'stocks') {
      const legacy = value.match(/^US([A-Z][A-Z0-9.-]*)$/);
      const provider = value.match(/^([A-Z][A-Z0-9.-]*)\.(?:OQ|N|A|NY|NASDAQ)$/);
      const symbol = legacy?.[1] || provider?.[1];
      if (symbol) rows = lookup.all(market, `STOCK:US:${symbol}`, `STOCK:US:${symbol}`, `STOCK:US:${symbol}`) as Array<Record<string, string>>;
    }
    if (rows.length > 1) throw new Error('ambiguous instrument: specify market and venue');
    const row = rows[0];
    if (!row) return null;
    const type = ({ stocks: 'stock', options: 'option', crypto: 'crypto', prediction: 'prediction' } as const)[market];
    return { id: row.id, type, venue: row.venue, symbol: row.symbol, title: row.title, aliases: JSON.parse(row.aliases) as string[] };
  }

  recordEmptyBackfill(job:DataBackfillJob,source:string,fetchedAt:string) {
    const observed=Date.parse(fetchedAt);
    if(!/^backfill_plan_[a-f0-9]{64}$/.test(job.id)||job.market!=='crypto'||job.dataset!=='bars'||source!=='binance-public-history'
      ||!job.leaseOwner||!Number.isFinite(observed)||observed<Date.parse(job.to)||observed>Date.now())return false;
    const result=this.db.prepare(`INSERT OR IGNORE INTO empty_backfill_receipts_v1(job_id,source,fetched_at)
      SELECT id,?,? FROM data_backfill_jobs WHERE id=? AND market=? AND dataset=? AND instrument=? AND timeframe=? AND from_at=? AND to_at=?
      AND status='running' AND lease_owner=? AND lease_expires_at>?`).run(source,new Date(observed).toISOString(),
        job.id,job.market,job.dataset,job.instrument,job.timeframe,job.from,job.to,job.leaseOwner,new Date().toISOString());
    return result.changes===1;
  }

  listEmptyBackfillReceipts(instrument:string,timeframe:string,from:string,to:string) {
    return this.db.prepare(`SELECT j.id,j.from_at AS start,j.to_at AS end,r.source FROM empty_backfill_receipts_v1 r JOIN data_backfill_jobs j ON j.id=r.job_id
      WHERE j.market='crypto' AND j.dataset='bars' AND j.instrument=? AND j.timeframe=? AND j.to_at>? AND j.from_at<?
      AND r.source='binance-public-history' AND r.fetched_at>=j.to_at ORDER BY r.fetched_at DESC,j.id LIMIT 65`)
      .all(instrument,timeframe,from,to) as Array<{id:string;start:string;end:string;source:string}>;
  }

  listDiscrepancies(market: MarketId, instrument?: string, bounded?: {timeframe:string; limit:number}): DataDiscrepancy[] {
    const rows = (bounded && instrument
      ? this.db.prepare('SELECT * FROM data_discrepancies WHERE market = ? AND instrument = ? AND timeframe = ? ORDER BY created_at DESC,id LIMIT ?').all(market,instrument,bounded.timeframe,bounded.limit)
      : instrument
      ? this.db.prepare('SELECT * FROM data_discrepancies WHERE market = ? AND instrument = ? ORDER BY created_at DESC').all(market, instrument)
      : this.db.prepare('SELECT * FROM data_discrepancies WHERE market = ? ORDER BY created_at DESC').all(market)) as Array<Record<string, any>>;
    return rows.map(row => ({ id: String(row.id), market: row.market as MarketId, instrument: String(row.instrument), timeframe: String(row.timeframe), sourceA: String(row.source_a), sourceB: String(row.source_b), status: 'partial', reason: String(row.reason), evidence: JSON.parse(String(row.evidence)), createdAt: String(row.created_at) }));
  }

  private async rejectConflictingBars(input: { market: MarketId; instrument: string; timeframe: string; source: string; rows: BarRow[]; adjustment?: string; timezone?: string }): Promise<void> {
    const candidates = this.db.prepare('SELECT p.path, m.source, m.adjustment, m.timezone FROM dataset_partitions p JOIN dataset_manifests m ON m.id = p.manifest_id WHERE p.market = ? AND p.dataset = ? AND p.instrument = ? AND p.timeframe = ? AND m.source != ? AND p.status = ? ORDER BY p.published_at DESC LIMIT 12')
      .all(input.market, 'bars', input.instrument, input.timeframe, input.source, 'committed') as Array<{ path: string; source: string; adjustment: string; timezone: string }>;
    if (!candidates.length) return;
    const incoming = new Map(input.rows.map(row => [Date.parse(row.timestamp), row]));
    const instance = await DuckDBInstance.create(':memory:', { memory_limit: '512MB', threads: '1' });
    const connection = await instance.connect();
    try {
      for (const candidate of candidates) {
        const candidateAdjustment = /^yahoo-finance-history(?::|$)/i.test(candidate.source) && candidate.adjustment === 'unadjusted' ? 'unknown' : candidate.adjustment;
        if (!fs.existsSync(candidate.path) || candidateAdjustment !== (input.adjustment || 'unadjusted') || candidate.timezone !== (input.timezone || 'UTC')) continue;
        const result = await connection.runAndReadAll(`SELECT observation_ts AS timestamp, close FROM read_parquet('${sqlPath(candidate.path)}') ORDER BY observation_ts`);
        const evidence: DataDiscrepancy['evidence'] = [];
        for (const row of result.getRowObjectsJS() as Array<Record<string, unknown>>) {
          const time = row.timestamp instanceof Date ? row.timestamp.getTime() : Date.parse(String(row.timestamp));
          const next = incoming.get(time);
          const closeA = Number(row.close);
          if (!next || !Number.isFinite(closeA) || closeA <= 0) continue;
          const differencePct = Math.abs(next.close - closeA) / closeA * 100;
          if (differencePct > (input.market === 'stocks' || input.market === 'options' ? 0.5 : 1)) evidence.push({ timestamp: new Date(time).toISOString(), closeA, closeB: next.close, differencePct });
        }
        if (!evidence.length) continue;
        const id = `discrepancy_${hash({ market: input.market, instrument: input.instrument, timeframe: input.timeframe, sourceA: candidate.source, sourceB: input.source, evidence }).slice(0, 24)}`;
        const reason = `${candidate.source} 与 ${input.source} 的 ${evidence.length} 个重叠收盘价超出同市场容差`;
        this.db.prepare('INSERT OR IGNORE INTO data_discrepancies (id,market,instrument,timeframe,source_a,source_b,status,reason,evidence,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(id, input.market, input.instrument, input.timeframe, candidate.source, input.source, 'partial', reason, JSON.stringify(evidence), new Date().toISOString());
        throw new Error(`provider conflict: ${reason}`);
      }
    } finally { connection.closeSync(); instance.closeSync(); }
  }

  async stageBars(input: { market: MarketId; dataset: string; instrument: string; timeframe: string; source: string; publishedAt: string; rows: BarRow[]; fieldVersion?: string; timezone?: string; adjustment?: string; units?: Record<string, string> }, canPublish?: () => boolean, onPublished?: () => void): Promise<DatasetPartition & { quality: DataQualityReport }> {
    if (canPublish && !canPublish()) throw new Error('任务已暂停、取消或租约失效，禁止发布');
    if (!MARKET_IDS.includes(input.market)) throw new Error('invalid market');
    validateInstrument(input.market, input.instrument);
    this.resolveInstrument(input.market, input.instrument);
    if (!input.dataset || !input.timeframe || !input.source) throw new Error('dataset, timeframe and source are required');
    const contract = this.listProviderContracts(input.market).find(item => (item.provider === input.source || input.source.startsWith(`${item.provider}:`)) && item.datasets.includes(input.dataset));
    if (contract) {
      if ((input.timezone || 'UTC') !== contract.timezone) throw new Error('provider timezone mismatch');
      for (const [field, expectedUnit] of Object.entries(contract.units)) {
        if (input.units?.[field] !== expectedUnit) throw new Error(`provider unit mismatch for ${field}`);
      }
    }
    const publishedAt = Date.parse(input.publishedAt);
    if (!Number.isFinite(publishedAt)) throw new Error('invalid publishedAt');
    const yahooHistory = input.market === 'stocks' && /^yahoo-finance-history(?::|$)/i.test(input.source);
    const adjustment = yahooHistory ? 'unknown' : input.adjustment || 'unadjusted';
    const quality = qualityReport(input.rows);
    if (!quality.valid) throw new Error(`quality gate rejected partition: ${quality.errors.join('; ')}`);
    await this.rejectConflictingBars({ ...input, adjustment });
    const first = Date.parse(input.rows[0].timestamp);
    const last = Date.parse(input.rows[input.rows.length - 1].timestamp);
    const year = new Date(first).getUTCFullYear();
    const month = String(new Date(first).getUTCMonth() + 1).padStart(2, '0');
    const contentHash = hash({ ...input, adjustment, rows: input.rows });
    const partitionId = `partition_${contentHash.slice(0, 24)}`;
    const manifestId = `manifest_${contentHash.slice(0, 24)}`;
    const relative = path.join(input.market, input.dataset, input.instrument, input.timeframe, String(year), month, `${contentHash}.parquet`);
    const finalPath = path.join(this.lakeRoot, relative);
    const stagePath = path.join(this.lakeRoot, '.staging', `${contentHash}.parquet.tmp`);
    ensureDir(path.dirname(finalPath));
    if (fs.existsSync(finalPath) && this.db.prepare('SELECT id FROM dataset_partitions WHERE id = ? AND status = ?').get(partitionId,'committed')) {
      this.db.transaction(()=>{if(canPublish && !canPublish())throw Error('任务已暂停、取消或租约失效，禁止发布');onPublished?.();})();
      return { id: partitionId, manifestId, path: finalPath, dataset: input.dataset, market: input.market, instrument: input.instrument, timeframe: input.timeframe, periodStart: new Date(first).toISOString(), periodEnd: new Date(last).toISOString(), publishedAt: new Date(publishedAt).toISOString(), fetchedAt: new Date().toISOString(), rowCount: input.rows.length, status: 'committed', contentHash, quality };
    }

    assertStorageCapacity(this.lakeRoot,Math.max(1024*1024,input.rows.length*512));
    const budget=this.getDiagnostics();
    if(budget.usageBytes+input.rows.length*512>=budget.quotaBytes*.9)throw Error('数据湖达到90%容量停止线，未归档新K线分区');
    const instance = await DuckDBInstance.create(':memory:', { memory_limit: '512MB', threads: '1' });
    const connection = await instance.connect();
    try {
      await connection.run('CREATE TABLE bars (observation_ts TIMESTAMP_MS, open DOUBLE, high DOUBLE, low DOUBLE, close DOUBLE, volume DOUBLE, published_at TIMESTAMP_MS, market VARCHAR, instrument VARCHAR, timeframe VARCHAR, source VARCHAR)');
      const appender = await connection.createAppender('bars');
      for (const row of input.rows) {
        appender.appendTimestampMilliseconds(timestampMillisValue(BigInt(Date.parse(row.timestamp))));
        appender.appendDouble(row.open); appender.appendDouble(row.high); appender.appendDouble(row.low); appender.appendDouble(row.close); appender.appendDouble(row.volume ?? 0);
        appender.appendTimestampMilliseconds(timestampMillisValue(BigInt(publishedAt)));
        appender.appendVarchar(input.market); appender.appendVarchar(input.instrument); appender.appendVarchar(input.timeframe); appender.appendVarchar(input.source); appender.endRow();
      }
      appender.closeSync();
      await connection.run(`COPY bars TO '${sqlPath(stagePath)}' (FORMAT PARQUET, COMPRESSION ZSTD)`);
    } finally { connection.closeSync(); instance.closeSync(); }
    const manifest: DatasetManifest = { id: manifestId, dataset: input.dataset, market: input.market, source: input.source, fieldVersion: input.fieldVersion || 'bars-v1', timezone: input.timezone || 'UTC', adjustment, createdAt: new Date().toISOString(), contentHash, units: input.units ? { ...input.units } : {} };
    const partition: DatasetPartition = { id: partitionId, manifestId, path: finalPath, dataset: input.dataset, market: input.market, instrument: input.instrument, timeframe: input.timeframe, periodStart: new Date(first).toISOString(), periodEnd: new Date(last).toISOString(), publishedAt: new Date(publishedAt).toISOString(), fetchedAt: manifest.createdAt, rowCount: input.rows.length, status: 'committed', contentHash };
    const previous = this.db.prepare('SELECT id FROM data_revisions WHERE market = ? AND dataset = ? AND instrument = ? AND timeframe = ? ORDER BY published_at DESC, id DESC LIMIT 1').get(input.market, input.dataset, input.instrument, input.timeframe) as { id?: string } | undefined;
    const revision: DataRevision = { id: `revision_${partitionId}`, dataset: input.dataset, market: input.market, instrument: input.instrument, timeframe: input.timeframe, partitionId, publishedAt: partition.publishedAt, contentHash, ...(previous?.id ? { supersedes: String(previous.id) } : {}) };
    this.db.transaction(() => {
      if (canPublish && !canPublish()) throw new Error('任务已暂停、取消或租约失效，禁止发布');
      fs.renameSync(stagePath, finalPath);
      this.db.prepare('INSERT OR REPLACE INTO dataset_manifests (id,dataset,market,source,field_version,timezone,adjustment,created_at,content_hash,units_json) VALUES (?,?,?,?,?,?,?,?,?,?)').run(manifest.id, manifest.dataset, manifest.market, manifest.source, manifest.fieldVersion, manifest.timezone, manifest.adjustment, manifest.createdAt, manifest.contentHash, JSON.stringify(manifest.units));
      this.db.prepare('INSERT OR REPLACE INTO dataset_partitions (id,manifest_id,path,dataset,market,instrument,timeframe,period_start,period_end,published_at,fetched_at,row_count,status,content_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(partition.id, partition.manifestId, partition.path, partition.dataset, partition.market, partition.instrument, partition.timeframe, partition.periodStart, partition.periodEnd, partition.publishedAt, partition.fetchedAt, partition.rowCount, partition.status, partition.contentHash);
      this.db.prepare('INSERT OR REPLACE INTO dataset_partition_files (partition_id,file_hash) VALUES (?,?)').run(partition.id,crypto.createHash('sha256').update(fs.readFileSync(finalPath)).digest('hex'));
      this.db.prepare('INSERT OR REPLACE INTO data_quality_reports (partition_id, report, checked_at) VALUES (?, ?, ?)').run(partition.id, JSON.stringify(quality), quality.checkedAt);
      this.db.prepare('INSERT OR REPLACE INTO data_revisions (id,dataset,market,instrument,timeframe,partition_id,published_at,content_hash,supersedes,reason) VALUES (?,?,?,?,?,?,?,?,?,?)').run(revision.id, revision.dataset, revision.market, revision.instrument, revision.timeframe, revision.partitionId, revision.publishedAt, revision.contentHash, revision.supersedes || null, revision.reason || null);
      onPublished?.();
    })();
    if ((input.market === 'stocks' && /^[A-Z][A-Z0-9.]{0,9}$/.test(input.instrument)) ||
        (input.market === 'crypto' && /binance/i.test(input.source))) {
      const type = input.market === 'stocks' ? 'stock' : 'crypto';
      const venue = input.market === 'stocks' ? 'us' : 'binance';
      if (!this.resolveInstrument(input.market, input.instrument)) this.registerInstrument({ type, venue, symbol: input.instrument, title: input.instrument, aliases: [] });
    }
    return { ...partition, quality };
  }

  async queryBarsAsOf(input: { market: MarketId; instrument: string; timeframe: string; asOf: string; availability?: 'published' | 'observed' }): Promise<{ rows: Array<Record<string, unknown>>; dataStatus: 'historical' | 'unavailable'; source: string | null; adjustment?: string; updatedAt: string | null; reason?: string; snapshot?: PointInTimeSnapshot }> {
    const registered = this.resolveInstrument(input.market, input.instrument);
    input = { ...input, instrument: registered?.symbol || input.instrument };
    validateInstrument(input.market, input.instrument);
    if (this.listInstrumentQuarantine(input.market).some(item => item.instrument === input.instrument)) return { rows: [], dataStatus: 'unavailable', source: null, updatedAt: null, reason: '标的身份未确认，旧分区已隔离' };
    const asOf = Date.parse(input.asOf);
    if (!Number.isFinite(asOf)) throw new Error('invalid asOf');
    if (input.availability !== undefined && !['published','observed'].includes(input.availability)) throw new Error('invalid availability');
    const candidates = this.db.prepare('SELECT p.*, m.source AS source, m.adjustment AS adjustment FROM dataset_partitions p JOIN dataset_manifests m ON m.id = p.manifest_id WHERE p.market = ? AND p.dataset = ? AND p.instrument = ? AND p.timeframe = ? AND p.published_at <= ? AND p.status = ? ORDER BY p.period_start ASC, p.period_end ASC, p.published_at DESC, p.id DESC').all(input.market, 'bars', input.instrument, input.timeframe, new Date(asOf).toISOString(), 'committed') as Array<Record<string, any>>;
    const selected: Array<Record<string, any>> = [];
    const periods = new Set<string>();
    for (const candidate of candidates) {
      const fetchedAt = Date.parse(String(candidate.fetched_at));
      if (input.availability === 'observed' && (!Number.isFinite(fetchedAt) || fetchedAt > asOf)) continue;
      const periodKey = `${candidate.period_start}|${candidate.period_end}`;
      if (periods.has(periodKey)) continue;
      periods.add(periodKey);
      selected.push(candidate);
    }
    if (!selected.length) return { rows: [], dataStatus: 'unavailable', source: null, updatedAt: null, reason: input.availability === 'observed' ? '没有在 asOf 时点之前发布且已抓取的数据分区' : '没有在 asOf 时点之前发布的数据分区' };
    if(input.availability==='observed'){
      if(selected.length>200||selected.reduce((sum,row)=>sum+Number(row.row_count||0),0)>100_000)throw Error('observed snapshot exceeds partition or row limit');
      const root=fs.realpathSync(this.lakeRoot)+path.sep;let bytes=0;
      for(const part of selected){
        const real=fs.realpathSync(path.resolve(String(part.path))),stat=fs.statSync(real);bytes+=stat.size;
        if(!real.startsWith(root)||!stat.isFile()||bytes>128*1024*1024)throw Error('observed snapshot path is missing, oversized or outside the data lake');
        const file=this.db.prepare('SELECT file_hash AS fileHash FROM dataset_partition_files WHERE partition_id=?').get(part.id) as {fileHash?:string}|undefined;
        if(!file?.fileHash||!/^[a-f0-9]{64}$/.test(file.fileHash)||crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex')!==file.fileHash)throw Error('observed snapshot file hash evidence is missing or mismatched');
      }
    }
    const instance = await DuckDBInstance.create(':memory:', { memory_limit: '512MB', threads: '1' });
    const connection = await instance.connect();
    try {
      const rows: Array<Record<string, unknown>> = [];
      for (const partition of selected) {
        const reader = await connection.runAndReadAll(`SELECT observation_ts AS timestamp, open, high, low, close, volume, published_at, market, instrument, timeframe, source FROM read_parquet('${sqlPath(String(partition.path))}') ORDER BY observation_ts`);
        rows.push(...(reader.getRowObjectsJS() as Array<Record<string, unknown>>).filter(row => {
          const timestamp = row.timestamp instanceof Date ? row.timestamp.getTime() : Date.parse(String(row.timestamp));
          const publishedAt = Date.parse(String(row.published_at || ''));
          if (!Number.isFinite(timestamp) || timestamp > asOf) return false;
          return input.availability !== 'observed' || (Number.isFinite(publishedAt) && publishedAt <= asOf);
        }).map(row => {
          if (input.availability !== 'observed') return row;
          const publishedAt = Date.parse(String(row.published_at || ''));
          const fetchedAt = Date.parse(String(partition.fetched_at || ''));
          if (!Number.isFinite(publishedAt) || !Number.isFinite(fetchedAt) || fetchedAt > asOf) throw new Error('observed row lacks valid publication or server fetch evidence');
          return {
            ...row,
            __snapshotPartitionId: String(partition.id),
            availabilityObservedAt: new Date(Math.max(publishedAt, fetchedAt)).toISOString(),
          };
        }));
      }
      rows.sort((left, right) => Date.parse(String(left.timestamp)) - Date.parse(String(right.timestamp)));
      const latest = selected.reduce((current, candidate) => String(candidate.published_at) > String(current.published_at) ? candidate : current, selected[0]);
      const source = [...new Set(selected.map(item => String(item.source || '')).filter(Boolean))].join(', ');
      if (!rows.length) return { rows: [], dataStatus: 'unavailable', source: source || null, updatedAt: String(latest.published_at || ''), reason: '已发布分区中没有早于该 asOf 时点的 K 线观测' };
      const contentHash = crypto.createHash('sha256').update(selected.map(item => String(item.content_hash)).join('|')).digest('hex');
      const snapshot: PointInTimeSnapshot = { id: `snapshot_${input.availability === 'observed' ? 'observed_' : ''}${contentHash.slice(0, 24)}_${asOf}`, market: input.market, instrument: input.instrument, dataset: 'bars', timeframe: input.timeframe, asOf: new Date(asOf).toISOString(), partitionId: selected.map(item => String(item.id)).join(','), contentHash, source: source || null, createdAt: new Date().toISOString() };
      const proofBase = input.availability === 'observed' ? {version:2 as const,availability:'observed' as const,snapshotId:snapshot.id,asOf:snapshot.asOf,partitions:selected.map(item=>{
        const file=this.db.prepare('SELECT file_hash AS fileHash FROM dataset_partition_files WHERE partition_id=?').get(item.id) as {fileHash?:string}|undefined;
        if(!file?.fileHash || !/^[a-f0-9]{64}$/.test(file.fileHash))throw Error('observed snapshot lacks file hash evidence');
        return {partitionId:String(item.id),publishedAt:String(item.published_at),fetchedAt:String(item.fetched_at),fileHash:file.fileHash};
      }),rowEvidence:observedRowsEvidence(rows)} : null;
      const proof=proofBase?{...proofBase,contentHash:hash(proofBase)}:null;
      const verified=proof?await this.readSnapshotBarsVerified(snapshot,proof):null;
      this.db.transaction(()=>{
        const existingSnapshot=this.getSnapshot(snapshot.id);
        if(proof&&existingSnapshot&&(['market','instrument','dataset','timeframe','asOf','partitionId','contentHash','source'] as const).some(key=>existingSnapshot[key]!==snapshot[key]))throw Error('observed snapshot identity conflicts with saved snapshot');
        this.db.prepare('INSERT OR IGNORE INTO point_in_time_snapshots (id,market,instrument,dataset,timeframe,as_of,partition_id,content_hash,source,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(snapshot.id, snapshot.market, snapshot.instrument, snapshot.dataset, snapshot.timeframe, snapshot.asOf, snapshot.partitionId, snapshot.contentHash, snapshot.source, snapshot.createdAt);
        if(proof){const existing=this.db.prepare('SELECT proof_json FROM snapshot_availability_proofs WHERE snapshot_id=?').get(snapshot.id) as {proof_json:string}|undefined;if(existing && existing.proof_json!==stableJson(proof))throw Error('snapshot availability proof evidence changed');this.db.prepare('INSERT OR IGNORE INTO snapshot_availability_proofs (snapshot_id,proof_json) VALUES (?,?)').run(snapshot.id,stableJson(proof));}
      })();
      const adjustments=[...new Set(selected.map(row=>/^yahoo-finance-history(?::|$)/i.test(String(row.source)) && row.adjustment === 'unadjusted' ? 'unknown' : String(row.adjustment)))];
      return { rows:verified?verified.rows:rows.map(({ __snapshotPartitionId: _partitionId, ...row }) => row), dataStatus:verified?verified.dataStatus:'historical', source, adjustment:adjustments.length===1?adjustments[0]:'mixed', updatedAt: String(latest.published_at || ''), snapshot: this.getSnapshot(snapshot.id) || snapshot, ...(verified?.reason?{reason:verified.reason}:{}) };
    } finally { connection.closeSync(); instance.closeSync(); }
  }

  getSnapshot(id: string): PointInTimeSnapshot | null {
    const row = this.db.prepare('SELECT id,market,instrument,dataset,timeframe,as_of AS asOf,partition_id AS partitionId,content_hash AS contentHash,source,created_at AS createdAt FROM point_in_time_snapshots WHERE id = ?').get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    return { id: String(row.id), market: row.market as MarketId, instrument: String(row.instrument), dataset: String(row.dataset), timeframe: String(row.timeframe), asOf: String(row.asOf), partitionId: String(row.partitionId), contentHash: String(row.contentHash), source: row.source == null ? null : String(row.source), createdAt: String(row.createdAt) };
  }

  listSnapshots(input: { market?: MarketId; instrument?: string; timeframe?: string; asOfFrom?: string; asOfTo?: string; limit?: number } = {}): PointInTimeSnapshot[] {
    const limit = Math.max(1, Math.min(200, Math.trunc(input.limit || 100)));
    const clauses=['dataset=?'],values:unknown[]=['bars'];
    if(input.market){clauses.push('market=?');values.push(input.market);}if(input.instrument){clauses.push('instrument=?');values.push(input.instrument);}if(input.timeframe){clauses.push('timeframe=?');values.push(input.timeframe);}
    if(input.asOfFrom){clauses.push('as_of>=?');values.push(input.asOfFrom);}
    if(input.asOfTo){clauses.push('as_of<=?');values.push(input.asOfTo);}
    return (this.db.prepare(`SELECT id,market,instrument,dataset,timeframe,as_of AS asOf,partition_id AS partitionId,content_hash AS contentHash,source,created_at AS createdAt FROM point_in_time_snapshots WHERE ${clauses.join(' AND ')} ORDER BY as_of DESC,id LIMIT ?`).all(...values,limit) as Array<Record<string,unknown>>).map(row=>({id:String(row.id),market:row.market as MarketId,instrument:String(row.instrument),dataset:String(row.dataset),timeframe:String(row.timeframe),asOf:String(row.asOf),partitionId:String(row.partitionId),contentHash:String(row.contentHash),source:row.source==null?null:String(row.source),createdAt:String(row.createdAt)}));
  }

  async readSnapshotBarsExact(snapshot: PointInTimeSnapshot, budget?: {maxRows:number;maxFileBytes:number}): Promise<{snapshot:PointInTimeSnapshot;rows:Array<Record<string,unknown>>;dataStatus:'historical'|'unavailable';source:string|null;updatedAt:null;publishedAt:string|null;sourceCapturedAt:null;serverFetchedAt:string|null;adjustment:string;currency:string|null;session:string|null;coverage:{start:string|null;end:string|null;rows:number};reason?:string}> {
    return this.readSnapshotBarsVerified(snapshot,undefined,budget);
  }

  allSnapshotPartitionsRevised(snapshot:PointInTimeSnapshot) {
    const ids=snapshot.partitionId.split(',');
    if(!ids.length||ids.length>200)return false;
    const revision=this.db.prepare(`SELECT 1 FROM data_revisions a
      JOIN data_revisions b ON b.supersedes=a.id AND b.published_at>a.published_at
      JOIN dataset_partitions p ON p.id=a.partition_id JOIN dataset_partitions q ON q.id=b.partition_id
      JOIN dataset_manifests m ON m.id=p.manifest_id JOIN dataset_manifests n ON n.id=q.manifest_id
      WHERE p.id=? AND b.dataset=a.dataset AND b.market=a.market AND b.instrument=a.instrument AND b.timeframe=a.timeframe
      AND q.status='committed' AND p.period_start=q.period_start AND p.period_end=q.period_end
      AND m.source=n.source AND m.adjustment=n.adjustment AND m.timezone=n.timezone LIMIT 1`);
    return ids.every(id=>!!revision.get(id));
  }

  private async readSnapshotBarsVerified(snapshot: PointInTimeSnapshot, candidateProof?:SnapshotAvailabilityProof, budget?: {maxRows:number;maxFileBytes:number}): Promise<{snapshot:PointInTimeSnapshot;rows:Array<Record<string,unknown>>;dataStatus:'historical'|'unavailable';source:string|null;updatedAt:null;publishedAt:string|null;sourceCapturedAt:null;serverFetchedAt:string|null;adjustment:string;currency:string|null;session:string|null;coverage:{start:string|null;end:string|null;rows:number};reason?:string}> {
    const saved=this.getSnapshot(snapshot.id);
    if(!candidateProof&&(!saved||JSON.stringify(saved)!==JSON.stringify(snapshot)))throw Error('point-in-time snapshot reference does not match catalog record');
    const ids=snapshot.partitionId.split(',');
    if(!ids.length||ids.length>200||ids.some(id=>!id))throw Error('snapshot partition reference is invalid');
    const selected=ids.map(id=>this.db.prepare('SELECT p.*,m.source,m.adjustment,m.timezone,m.units_json FROM dataset_partitions p JOIN dataset_manifests m ON m.id=p.manifest_id WHERE p.id=?').get(id) as Record<string,any>|undefined);
    if(selected.some(row=>!row))throw Error('snapshot partition is no longer available');
    const parts=selected as Array<Record<string,any>>;
    const maxRows=Math.min(100_000,budget?.maxRows??100_000),maxFileBytes=Math.min(128*1024*1024,budget?.maxFileBytes??128*1024*1024);
    const availabilityProof=snapshot.id.startsWith('snapshot_observed_')?this.readAvailabilityProof(snapshot,parts,candidateProof):null;
    if(parts.some(row=>row.market!==snapshot.market||row.instrument!==snapshot.instrument||row.dataset!==snapshot.dataset||row.timeframe!==snapshot.timeframe||row.status!=='committed'))throw Error('snapshot partition scope or status does not match');
    if(parts.reduce((sum,row)=>sum+Number(row.row_count||0),0)>maxRows)throw Error(`saved snapshot exceeds the ${maxRows}-row read limit`);
    if(!Number.isFinite(Date.parse(snapshot.asOf))||parts.some(row=>!Number.isFinite(Date.parse(String(row.published_at)))||Date.parse(String(row.published_at))>Date.parse(snapshot.asOf)))throw Error('snapshot includes a partition published after its saved asOf or has invalid time');
    const expected=crypto.createHash('sha256').update(parts.map(row=>String(row.content_hash)).join('|')).digest('hex');
    if(expected!==snapshot.contentHash)throw Error('snapshot partition content hash mismatch');
    const instance=await DuckDBInstance.create(':memory:',{memory_limit:'512MB',threads:'1'}),connection=await instance.connect();
    try {
      const rows:Array<Record<string,unknown>>=[];
      let totalFileBytes=0;
      for(const part of parts){const absolute=path.resolve(String(part.path)),root=fs.realpathSync(this.lakeRoot)+path.sep;const real=fs.realpathSync(absolute),stat=fs.statSync(real);totalFileBytes+=stat.size;if(!real.startsWith(root)||!stat.isFile()||totalFileBytes>maxFileBytes)throw Error('snapshot partition path is missing, oversized or outside the data lake');const expectedFile=this.db.prepare('SELECT file_hash FROM dataset_partition_files WHERE partition_id=?').get(part.id) as {file_hash?:string}|undefined;if(!expectedFile?.file_hash)throw Error('snapshot partition has no verified file hash');const actualFile=crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex');if(actualFile!==expectedFile.file_hash)throw Error('snapshot partition file hash mismatch');const result=await connection.runAndReadAll(`SELECT observation_ts AS timestamp,open,high,low,close,volume,published_at,market,instrument,timeframe,source FROM read_parquet('${sqlPath(real)}') ORDER BY observation_ts LIMIT ${maxRows+1}`);const found=result.getRowObjectsJS() as Array<Record<string,unknown>>;if(found.length>maxRows||found.length+rows.length>maxRows||found.length!==Number(part.row_count))throw Error('snapshot partition row count does not match catalog or exceeds read limit');rows.push(...found.map(row=>{const fetchedAt=Date.parse(String(part.fetched_at||''));if(availabilityProof&&(!Number.isFinite(fetchedAt)||fetchedAt>Date.parse(snapshot.asOf)))return row;const publishedAt=Date.parse(String(row.published_at||''));return {...row,__snapshotPartitionId:String(part.id),...(availabilityProof?{availabilityObservedAt:new Date(Math.max(publishedAt,fetchedAt)).toISOString()}:{})};}));}
      const cutoff=Date.parse(snapshot.asOf),clipped=rows.filter(row=>{const at=row.timestamp instanceof Date?row.timestamp.getTime():Date.parse(String(row.timestamp)),published=Date.parse(String(row.published_at));return Number.isFinite(at)&&at<=cutoff&&Number.isFinite(published)&&published<=cutoff;}).sort((a,b)=>Date.parse(a.timestamp instanceof Date?a.timestamp.toISOString():String(a.timestamp))-Date.parse(b.timestamp instanceof Date?b.timestamp.toISOString():String(b.timestamp)));
      if(availabilityProof?.version===2){
        if(!availabilityProof.rowEvidence)throw Error('snapshot row availability proof is missing');
        const actual=observedRowsEvidence(clipped);
        if(actual.count!==availabilityProof.rowEvidence.count||actual.rowsHash!==availabilityProof.rowEvidence.rowsHash
          ||actual.firstObservedAt!==availabilityProof.rowEvidence.firstObservedAt||actual.lastObservedAt!==availabilityProof.rowEvidence.lastObservedAt){
          throw Error('snapshot row availability proof evidence changed');
        }
      }
      const publicRows=clipped.map(({__snapshotPartitionId:_partitionId,...row})=>row);
      const sources=[...new Set(parts.map(row=>String(row.source||'')).filter(Boolean))],adjustments=[...new Set(parts.map(row=>/^yahoo-finance-history(?::|$)/i.test(String(row.source))&&row.adjustment==='unadjusted'?'unknown':String(row.adjustment)))];
      const frozenPriceUnits=parts.map(row=>{try{const units=JSON.parse(String(row.units_json||'null'));return typeof units?.price==='string'?units.price:null;}catch{return null;}});
      const currency=frozenPriceUnits.length&&frozenPriceUnits.every(unit=>unit===frozenPriceUnits[0])&&/^[A-Z]{3,5}$/.test(frozenPriceUnits[0]||'')?frozenPriceUnits[0]:null;
      const publishedAt=parts.map(row=>String(row.published_at)).sort().at(-1)||null;
      const serverFetchedAt=parts.map(row=>String(row.fetched_at)).sort().at(-1)||null;
      const iso=(value:unknown)=>{const date=value instanceof Date?value:new Date(String(value));return Number.isFinite(date.getTime())?date.toISOString():null;};
      return {snapshot,rows:publicRows,dataStatus:publicRows.length?'historical':'unavailable',source:sources.join(', ')||null,updatedAt:null,publishedAt,sourceCapturedAt:null,serverFetchedAt,adjustment:adjustments.length===1?adjustments[0]:'mixed',currency,session:null,coverage:{start:publicRows.length?iso(publicRows[0].timestamp):null,end:publicRows.length?iso(publicRows.at(-1)!.timestamp):null,rows:publicRows.length},...(!publicRows.length?{reason:'saved snapshot partitions contain no observations at its asOf'}:{})};
    } finally {connection.closeSync();instance.closeSync();}
  }

  private readAvailabilityProof(snapshot:PointInTimeSnapshot,parts:Array<Record<string,any>>,candidateProof?:SnapshotAvailabilityProof):SnapshotAvailabilityProof {
    const stored=this.db.prepare('SELECT proof_json FROM snapshot_availability_proofs WHERE snapshot_id=?').get(snapshot.id) as {proof_json:string}|undefined;
    let proof:SnapshotAvailabilityProof;try{proof=candidateProof||JSON.parse(stored?.proof_json||'');}catch{throw Error('snapshot availability proof evidence is missing or invalid');}
    const {contentHash,...base}=proof;
    if(![1,2].includes(proof.version)||proof.availability!=='observed'||proof.snapshotId!==snapshot.id||proof.asOf!==snapshot.asOf||!Array.isArray(proof.partitions)||proof.partitions.length!==parts.length||contentHash!==hash(base))throw Error('snapshot availability proof evidence is invalid');
    if(proof.version===2){
      const rows=proof.rowEvidence;
      if(!rows||rows.rule!=='max(row-published-at,partition-fetched-at)'||!Number.isInteger(rows.count)||rows.count<0
        ||!/^[a-f0-9]{64}$/.test(rows.rowsHash)
        ||(rows.count===0&&(rows.firstObservedAt!==null||rows.lastObservedAt!==null))
        ||(rows.count>0&&(!rows.firstObservedAt||!rows.lastObservedAt||!Number.isFinite(Date.parse(rows.firstObservedAt))||!Number.isFinite(Date.parse(rows.lastObservedAt))))){
        throw Error('snapshot row availability proof evidence is invalid');
      }
    }else if(proof.rowEvidence!==undefined)throw Error('legacy snapshot availability proof contains unexpected row evidence');
    for(let i=0;i<parts.length;i++){
      const p=parts[i],e=proof.partitions[i],file=this.db.prepare('SELECT file_hash AS fileHash FROM dataset_partition_files WHERE partition_id=?').get(p.id) as {fileHash?:string}|undefined;
      if(!e||e.partitionId!==p.id||e.publishedAt!==p.published_at||e.fetchedAt!==p.fetched_at||e.fileHash!==file?.fileHash||!Number.isFinite(Date.parse(e.fetchedAt))||Date.parse(e.fetchedAt)>Date.parse(snapshot.asOf))throw Error('snapshot availability proof evidence changed');
    }
    return proof;
  }

  /** Verify an exact saved snapshot and expose only its persisted partition file hashes and proof metadata. */
  async readSnapshotProofExact(snapshot:PointInTimeSnapshot):Promise<{snapshot:PointInTimeSnapshot;dataStatus:'historical'|'unavailable';fileHashes:Array<{partitionId:string;fileHash:string}>;source:string|null;publishedAt:string|null;serverFetchedAt:string|null;adjustment:string;currency:string|null;session:string|null;coverage:{start:string|null;end:string|null;rows:number};availabilityProof:SnapshotAvailabilityProof|null;reason?:string}> {
    const verified=await this.readSnapshotBarsExact(snapshot),ids=snapshot.partitionId.split(',');
    const fileHashes=ids.map(partitionId=>{const row=this.db.prepare('SELECT file_hash AS fileHash FROM dataset_partition_files WHERE partition_id=?').get(partitionId) as {fileHash?:string}|undefined;return row?.fileHash?{partitionId,fileHash:String(row.fileHash)}:null;}).filter((row):row is {partitionId:string;fileHash:string}=>row!==null);
    const parts=ids.map(id=>this.db.prepare('SELECT * FROM dataset_partitions WHERE id=?').get(id) as Record<string,any>);
    return {snapshot:verified.snapshot,dataStatus:verified.dataStatus,fileHashes,source:verified.source,publishedAt:verified.publishedAt,serverFetchedAt:verified.serverFetchedAt,adjustment:verified.adjustment,currency:verified.currency,session:verified.session,coverage:verified.coverage,availabilityProof:snapshot.id.startsWith('snapshot_observed_')?this.readAvailabilityProof(snapshot,parts):null,...(verified.reason?{reason:verified.reason}:{})};
  }

  /** Confirm that a fixed snapshot tuple and its committed manifest lineage are still present, even if a legacy file hash is absent. */
  verifyReplaySnapshot(proof:{id:string;contentHash:string;asOf:string;source:string|null;timeframe:string;adjustment:string;serverFetchedAt:string|null},currency:string,market:MarketId,instrument:string):boolean {
    try {
      const snapshot=this.getSnapshot(proof.id),identity=this.resolveInstrument(market,instrument);if(!snapshot||!identity||identity.id!==instrument||snapshot.market!==market||snapshot.instrument!==identity.symbol||snapshot.contentHash!==proof.contentHash||snapshot.asOf!==proof.asOf||snapshot.timeframe!==proof.timeframe||snapshot.dataset!=='bars'||!this.verifySavedSnapshotTuple(snapshot).verified)return false;
      const parts=snapshot.partitionId.split(',').map(id=>this.db.prepare('SELECT p.*,m.source,m.adjustment,m.units_json,f.file_hash AS fileHash FROM dataset_partitions p JOIN dataset_manifests m ON m.id=p.manifest_id LEFT JOIN dataset_partition_files f ON f.partition_id=p.id WHERE p.id=?').get(id) as Record<string,any>|undefined);
      if(parts.some(part=>!part))return false;const selected=parts as Array<Record<string,any>>;
      const cutoff=Date.parse(snapshot.asOf);if(!Number.isFinite(cutoff)||selected.some(row=>!Number.isFinite(Date.parse(String(row.published_at)))||Date.parse(String(row.published_at))>cutoff))return false;
      if(snapshot.id.startsWith('snapshot_observed_'))this.readAvailabilityProof(snapshot,selected);
      const sources=[...new Set(selected.map(row=>String(row.source||'')).filter(Boolean))],adjustments=[...new Set(selected.map(row=>/^yahoo-finance-history(?::|$)/i.test(String(row.source))&&row.adjustment==='unadjusted'?'unknown':String(row.adjustment)))],units=selected.map(row=>{try{const value=JSON.parse(String(row.units_json||'null'));return typeof value?.price==='string'?value.price:null;}catch{return null;}});
      if((sources.join(', ')||null)!==proof.source||(adjustments.length===1?adjustments[0]:'mixed')!==proof.adjustment||(selected.map(row=>String(row.fetched_at)).sort().at(-1)||null)!==proof.serverFetchedAt||!units.length||!units.every(unit=>unit===currency))return false;
      const root=fs.realpathSync(this.lakeRoot)+path.sep;let bytes=0;
      for(const part of selected){const real=fs.realpathSync(path.resolve(String(part.path))),stat=fs.statSync(real);bytes+=stat.size;if(!real.startsWith(root)||!stat.isFile()||bytes>128*1024*1024||!/^[a-f0-9]{64}$/.test(String(part.fileHash||''))||crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex')!==part.fileHash)return false;}
      return true;
    } catch {return false;}
  }

  fingerprintReplaySnapshot(proof:{id:string;contentHash:string;asOf:string;source:string|null;timeframe:string;adjustment:string;serverFetchedAt:string|null},currency:string,market:MarketId,instrument:string):string|null {
    if(!this.verifyReplaySnapshot(proof,currency,market,instrument))return null;
    const snapshot=this.getSnapshot(proof.id);if(!snapshot)return null;
    const partitions=snapshot.partitionId.split(',').map(id=>this.db.prepare('SELECT p.*,m.source AS manifest_source,m.field_version AS manifest_field_version,m.timezone AS manifest_timezone,m.adjustment AS manifest_adjustment,m.created_at AS manifest_created_at,m.content_hash AS manifest_content_hash,m.units_json AS manifest_units_json,f.file_hash AS file_hash FROM dataset_partitions p JOIN dataset_manifests m ON m.id=p.manifest_id JOIN dataset_partition_files f ON f.partition_id=p.id WHERE p.id=?').get(id));
    if(partitions.some(row=>!row))return null;return hash({snapshot,partitions});
  }

  /** Read an exact saved identity and bounded file proof without querying or writing bars. */
  readWorkflowSnapshot(market: MarketId, id: string): { id: string; instrument: string; contentHash: string; verificationHash: string } | null {
    try {
      if (typeof id !== 'string' || !id || id.length > 200) return null;
      const root = fs.realpathSync(this.lakeRoot);
      let remaining = 8 * 1024 * 1024;
      const file = (location: string) => {
        const actual = fs.realpathSync(location), local = path.relative(root, actual);
        if (!local || path.isAbsolute(local) || local === '..' || local.startsWith('..' + path.sep)) throw Error('快照不在数据湖内');
        const stat = fs.statSync(actual);
        if (!stat.isFile() || stat.size > remaining) throw Error('快照文件无法读取或超出流程核验预算');
        const fd = fs.openSync(actual, 'r');
        try {
          const buffer = Buffer.alloc(stat.size + 1);
          let length = 0;
          while (length < buffer.length) {
            const count = fs.readSync(fd, buffer, length, buffer.length - length, null);
            if (!count) break;
            length += count;
          }
          if (length !== stat.size) throw Error('快照文件在核验期间变化');
          remaining -= length;
          return buffer.subarray(0, length);
        } finally { fs.closeSync(fd); }
      };
      if (id.startsWith('option_snapshot_')) {
        if (market !== 'options') return null;
        const record = this.optionSnapshotRecord(id);
        if (!record || record.market !== market || !Number.isFinite(Date.parse(record.fetchedAt)) || Date.parse(record.fetchedAt) > Date.now()) return null;
        const bytes = file(record.path);
        if (!this.optionSnapshotMatches(id, bytes)) return null;
        return { id, instrument: record.instrument, contentHash: record.contentHash,
          verificationHash: hash({ id, instrument: record.instrument, fetchedAt: record.fetchedAt, fileHash: crypto.createHash('sha256').update(bytes).digest('hex') }) };
      }
      const snapshot = this.getSnapshot(id);
      if (!snapshot || snapshot.market !== market || snapshot.dataset !== 'bars' || !Number.isFinite(Date.parse(snapshot.asOf)) || Date.parse(snapshot.asOf) > Date.now()) return null;
      const proof = this.verifySavedSnapshotTuple(snapshot), instrument = this.resolveInstrument(market, snapshot.instrument)?.id;
      if (!proof.verified || !instrument || !proof.partitions.length) return null;
      const partitions = proof.partitions.map(part => {
        const row = this.db.prepare('SELECT * FROM dataset_partitions WHERE id=?').get(part.id) as Record<string, any> | undefined;
        if (!row || !part.fileHash || !Number.isFinite(Date.parse(row.published_at)) || Date.parse(row.published_at) > Date.parse(snapshot.asOf) ||
            crypto.createHash('sha256').update(file(String(row.path))).digest('hex') !== part.fileHash) throw Error('固定分区文件或发布时间不可核验');
        return row;
      });
      const availabilityProof = id.startsWith('snapshot_observed_') ? this.readAvailabilityProof(snapshot, partitions) : null;
      return { id, instrument, contentHash: snapshot.contentHash, verificationHash: hash({ snapshot, partitions: proof.partitions, availabilityProof }) };
    } catch { return null; }
  }

  verifySavedSnapshotTuple(snapshot:PointInTimeSnapshot):{snapshot:PointInTimeSnapshot;partitions:Array<{id:string;contentHash:string;fileHash:string|null}>;verified:boolean;reason?:string}{
    const saved=this.getSnapshot(snapshot.id);if(!saved||JSON.stringify(saved)!==JSON.stringify(snapshot))return {snapshot,partitions:[],verified:false,reason:'固定快照元组与目录中的保存记录不一致'};
    const ids=snapshot.partitionId.split(',');if(!ids.length||ids.length>200||ids.some(id=>!id))return {snapshot,partitions:[],verified:false,reason:'固定快照分区引用无效'};
    const rows=ids.map(id=>this.db.prepare('SELECT p.id,p.content_hash AS contentHash,p.status,p.market,p.instrument,p.dataset,p.timeframe,m.content_hash AS manifestHash,f.file_hash AS fileHash FROM dataset_partitions p JOIN dataset_manifests m ON m.id=p.manifest_id LEFT JOIN dataset_partition_files f ON f.partition_id=p.id WHERE p.id=?').get(id) as Record<string,any>|undefined);
    if(rows.some(row=>!row))return {snapshot,partitions:[],verified:false,reason:'固定快照分区或清单不存在'};
    const selected=rows as Array<Record<string,any>>,expected=crypto.createHash('sha256').update(selected.map(row=>String(row.contentHash)).join('|')).digest('hex');
    if(expected!==snapshot.contentHash||selected.some(row=>row.status!=='committed'||row.market!==snapshot.market||row.instrument!==snapshot.instrument||row.dataset!==snapshot.dataset||row.timeframe!==snapshot.timeframe||row.manifestHash!==row.contentHash))return {snapshot,partitions:[],verified:false,reason:'固定快照与已提交分区或清单 Hash 不一致'};
    return {snapshot,partitions:selected.map(row=>({id:String(row.id),contentHash:String(row.contentHash),fileHash:row.fileHash?String(row.fileHash):null})),verified:true,...(selected.some(row=>!row.fileHash)?{reason:'固定快照及分区清单存在，但旧记录缺少原始文件 Hash；不补造文件证明'}:{})};
  }

  listRevisions(market?: MarketId): DataRevision[] {
    const rows = (market
      ? this.db.prepare('SELECT id,dataset,market,instrument,timeframe,partition_id AS partitionId,published_at AS publishedAt,content_hash AS contentHash,supersedes,reason FROM data_revisions WHERE market = ? ORDER BY published_at, id').all(market)
      : this.db.prepare('SELECT id,dataset,market,instrument,timeframe,partition_id AS partitionId,published_at AS publishedAt,content_hash AS contentHash,supersedes,reason FROM data_revisions ORDER BY published_at, id').all()) as Array<Record<string, unknown>>;
    return rows.map(row => ({ id: String(row.id), dataset: String(row.dataset), market: row.market as MarketId, instrument: String(row.instrument), timeframe: String(row.timeframe), partitionId: String(row.partitionId), publishedAt: String(row.publishedAt), contentHash: String(row.contentHash), ...(row.supersedes ? { supersedes: String(row.supersedes) } : {}), ...(row.reason ? { reason: String(row.reason) } : {}) }));
  }

  saveCorporateAction(input: CorporateAction): CorporateAction {
    if (input.market !== 'stocks') throw new Error('Corporate actions are only supported for stocks');
    validateInstrument(input.market, input.instrument);
    if (!['split', 'dividend', 'symbol-change', 'delisting'].includes(input.kind)) throw new Error('Invalid corporate action kind');
    if (!Number.isFinite(Date.parse(input.effectiveAt)) || !input.source?.trim()) throw new Error('Corporate action requires effectiveAt and source');
    if(input.publishedAt && !Number.isFinite(Date.parse(input.publishedAt))) throw new Error('Corporate action publication time invalid');
    if(input.observedAt && !Number.isFinite(Date.parse(input.observedAt))) throw new Error('Corporate action observation time invalid');
    if (input.kind === 'split' && (!Number.isFinite(input.factor) || Number(input.factor) <= 0)) throw new Error('Split factor must be positive');
    if (input.kind === 'dividend' && (!Number.isFinite(input.factor) || Number(input.factor) < 0)) throw new Error('Dividend amount must be nonnegative');
    if (input.kind === 'symbol-change' && (!input.oldSymbol || !input.newSymbol || input.oldSymbol === input.newSymbol)) throw new Error('Symbol change requires distinct old and new symbols');
    return this.db.transaction(() => {
    const effectiveAt = new Date(input.effectiveAt).toISOString();
    const publishedAt = input.publishedAt ? new Date(input.publishedAt).toISOString() : null;
    const observedAt = input.observedAt ? new Date(input.observedAt).toISOString() : null;
    if(input.paymentAt!==undefined&&(input.kind!=='dividend'||!Number.isFinite(Date.parse(input.paymentAt))||Date.parse(input.paymentAt)<Date.parse(effectiveAt)))throw Error('Dividend payment date invalid or precedes ex-date');
    const paymentAt=input.paymentAt?new Date(input.paymentAt).toISOString():null;
    const prior=this.db.prepare('SELECT payment_at FROM corporate_actions WHERE id=?').get(input.id) as {payment_at:string|null}|undefined;
    if(prior?.payment_at&&paymentAt&&prior.payment_at!==paymentAt)throw Error('Corporate payment date conflict; preserve original evidence for review');
    if (input.currency && !/^[A-Z]{3}$/.test(input.currency.trim().toUpperCase())) throw new Error('Corporate action currency must be an ISO 4217 code');
    this.db.prepare(`INSERT INTO corporate_actions (id,market,instrument,kind,effective_at,factor,old_symbol,new_symbol,source,published_at,observed_at,currency,payment_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET
      market=excluded.market,instrument=excluded.instrument,kind=excluded.kind,effective_at=excluded.effective_at,factor=excluded.factor,
      old_symbol=excluded.old_symbol,new_symbol=excluded.new_symbol,source=excluded.source,
      published_at=COALESCE(corporate_actions.published_at,excluded.published_at),
      observed_at=CASE WHEN corporate_actions.observed_at IS NULL THEN excluded.observed_at WHEN excluded.observed_at IS NULL THEN corporate_actions.observed_at ELSE MIN(corporate_actions.observed_at,excluded.observed_at) END,
      currency=COALESCE(corporate_actions.currency,excluded.currency),
      payment_at=COALESCE(corporate_actions.payment_at,excluded.payment_at)`).run(input.id,input.market,input.instrument,input.kind,effectiveAt,input.factor ?? null,input.oldSymbol || null,input.newSymbol || null,input.source.trim(),publishedAt,observedAt,input.currency?.trim().toUpperCase() || null,paymentAt);
    const saved=this.listCorporateActions('stocks', input.instrument).find(action => action.id === input.id)!;
    const previous=this.db.prepare('SELECT recorded_at,action_json,content_hash FROM corporate_action_versions WHERE action_id=? ORDER BY sequence DESC LIMIT 1').get(saved.id) as {recorded_at:string;action_json:string;content_hash:string}|undefined;
    if(previous){let priorAction:CorporateAction;try{priorAction=JSON.parse(previous.action_json);}catch{throw Error('corporate action version evidence is invalid');}if(previous.content_hash!==hash({version:1,recordedAt:previous.recorded_at,action:priorAction}))throw Error('corporate action version evidence hash mismatch');}
    const actionJson=stableJson(saved);
    if(!previous||previous.action_json!==actionJson){
      const last=this.db.prepare('SELECT recorded_at FROM corporate_action_versions ORDER BY recorded_at DESC LIMIT 1').get() as {recorded_at:string}|undefined;
      const lastMs=last?Date.parse(last.recorded_at):0;if(last&&!Number.isFinite(lastMs))throw Error('corporate action archive timestamp invalid');
      const recordedAt=new Date(Math.max(Date.now(),lastMs+1)).toISOString(),payload={version:1,recordedAt,action:saved};
      this.db.prepare('INSERT INTO corporate_action_versions (action_id,recorded_at,action_json,content_hash) VALUES (?,?,?,?)').run(saved.id,recordedAt,actionJson,hash(payload));
    }
    return saved;
    }).immediate();
  }

  listCorporateActions(market?: MarketId, instrument?: string): CorporateAction[] {
    const rows = (market && instrument
      ? this.db.prepare('SELECT id,market,instrument,kind,effective_at AS effectiveAt,payment_at AS paymentAt,factor,currency,old_symbol AS oldSymbol,new_symbol AS newSymbol,source,published_at AS publishedAt,observed_at AS observedAt FROM corporate_actions WHERE market = ? AND instrument = ? ORDER BY effective_at').all(market, instrument)
      : market
        ? this.db.prepare('SELECT id,market,instrument,kind,effective_at AS effectiveAt,payment_at AS paymentAt,factor,currency,old_symbol AS oldSymbol,new_symbol AS newSymbol,source,published_at AS publishedAt,observed_at AS observedAt FROM corporate_actions WHERE market = ? ORDER BY effective_at').all(market)
        : this.db.prepare('SELECT id,market,instrument,kind,effective_at AS effectiveAt,payment_at AS paymentAt,factor,currency,old_symbol AS oldSymbol,new_symbol AS newSymbol,source,published_at AS publishedAt,observed_at AS observedAt FROM corporate_actions ORDER BY effective_at').all()) as Array<Record<string, unknown>>;
    return rows.map(row => ({ id: String(row.id), market: row.market as MarketId as 'stocks', instrument: String(row.instrument), kind: row.kind as CorporateAction['kind'], effectiveAt: String(row.effectiveAt), ...(row.paymentAt == null ? {} : { paymentAt: String(row.paymentAt) }), ...(row.publishedAt == null ? {} : { publishedAt: String(row.publishedAt) }), ...(row.observedAt == null ? {} : { observedAt: String(row.observedAt) }), ...(row.factor == null ? {} : { factor: Number(row.factor) }), ...(row.currency ? { currency: String(row.currency) } : {}), ...(row.oldSymbol ? { oldSymbol: String(row.oldSymbol) } : {}), ...(row.newSymbol ? { newSymbol: String(row.newSymbol) } : {}), source: String(row.source) }));
  }

  listCorporateActionsAsOf(input:{market:'stocks';instrument:string;asOf:string}):{records:Array<{action:CorporateAction;recordedAt:string;contentHash:string}>;coverage:'partial';reason:string} {
    return this.readCorporateActionVersionsAsOf(input,false);
  }
  listCorporateActionVersionsAsOf(input:{market:'stocks';instrument:string;asOf:string}):{records:Array<{action:CorporateAction;recordedAt:string;contentHash:string}>;coverage:'partial';reason:string} {
    return this.readCorporateActionVersionsAsOf(input,true);
  }
  private readCorporateActionVersionsAsOf(input:{market:'stocks';instrument:string;asOf:string},allVersions:boolean):{records:Array<{action:CorporateAction;recordedAt:string;contentHash:string}>;coverage:'partial';reason:string} {
    if(input.market!=='stocks')throw Error('Corporate actions are only supported for stocks');
    const resolved=this.resolveInstrument(input.market,input.instrument),symbol=resolved?.symbol||input.instrument;
    validateInstrument('stocks',symbol);
    const cutoff=Date.parse(input.asOf);if(!Number.isFinite(cutoff))throw Error('invalid asOf');if(cutoff>Date.now())throw Error('future asOf is not permitted for corporate action history');
    const rows=this.db.prepare('SELECT sequence,action_id,recorded_at,action_json,content_hash FROM corporate_action_versions WHERE recorded_at<=? ORDER BY recorded_at DESC,sequence DESC LIMIT 20001').all(new Date(cutoff).toISOString()) as Array<{sequence:number;action_id:string;recorded_at:string;action_json:string;content_hash:string}>;
    if(rows.length>20000)throw Error('corporate action history exceeds read limit');
    const seen=new Set<string>(),records:Array<{action:CorporateAction;recordedAt:string;contentHash:string}>=[],identities=new Map<string,Set<string>>();
    for(const row of rows){
      let action:CorporateAction;try{action=JSON.parse(row.action_json);}catch{throw Error('corporate action version evidence is invalid');}
      if(!action||action.id!==row.action_id||row.content_hash!==hash({version:1,recordedAt:row.recorded_at,action}))throw Error('corporate action version evidence hash mismatch');
      if(allVersions){const scope=`${action.market}:${action.instrument}`,scopes=identities.get(action.id)||new Set<string>();scopes.add(scope);identities.set(action.id,scopes);}
      if(!allVersions&&seen.has(action.id))continue;
      if([action.publishedAt,action.observedAt].some(value=>value!==undefined&&(!Number.isFinite(Date.parse(value))||Date.parse(value)>cutoff)))continue;
      seen.add(action.id);
      if(action.market==='stocks'&&action.instrument===symbol)records.push({action,recordedAt:row.recorded_at,contentHash:row.content_hash});
    }
    if(allVersions&&[...identities.values()].some(scopes=>scopes.has(`stocks:${symbol}`)&&scopes.size>1))throw Error('corporate action identity changed across archived versions; review evidence');
    return {records,coverage:'partial',reason:'仅包含本地保存且可核验的版本；旧记录和未采集来源可能缺失，不能据此认定无公司行动'};
  }

  registerProviderContract(input: ProviderContract): ProviderContract {
    if (!MARKET_IDS.includes(input.market) || !input.provider?.trim() || !input.id?.trim() || !input.datasets.length) throw new Error('Provider contract is incomplete');
    if (!['point-in-time', 'latest'].includes(input.revisionPolicy)) throw new Error('Invalid provider revision policy');
    this.db.prepare('INSERT OR REPLACE INTO provider_contracts (id,provider,market,datasets,timezone,units,revision_policy,updated_at) VALUES (?,?,?,?,?,?,?,?)').run(input.id, input.provider.trim(), input.market, JSON.stringify([...input.datasets]), input.timezone || 'UTC', JSON.stringify(input.units || {}), input.revisionPolicy, new Date().toISOString());
    return { ...input, provider: input.provider.trim(), datasets: [...input.datasets], timezone: input.timezone || 'UTC', units: { ...input.units } };
  }

  listProviderContracts(market?: MarketId): ProviderContract[] {
    const rows = (market ? this.db.prepare('SELECT id,provider,market,datasets,timezone,units,revision_policy AS revisionPolicy FROM provider_contracts WHERE market = ? ORDER BY id').all(market) : this.db.prepare('SELECT id,provider,market,datasets,timezone,units,revision_policy AS revisionPolicy FROM provider_contracts ORDER BY id').all()) as Array<Record<string, unknown>>;
    return rows.map(row => ({ id: String(row.id), provider: String(row.provider), market: row.market as MarketId, datasets: JSON.parse(String(row.datasets)) as string[], timezone: String(row.timezone), units: JSON.parse(String(row.units)) as Record<string, string>, revisionPolicy: row.revisionPolicy as ProviderContract['revisionPolicy'] }));
  }

  listCoverage(market?: MarketId, instrument?: string, timeframe?: string): DataCoverage[] {
    const clauses: string[] = [];
    const values: string[] = [];
    if (market) { clauses.push('market = ?'); values.push(market); }
    if (instrument) { clauses.push('instrument = ?'); values.push(instrument); }
    if (timeframe) { clauses.push('timeframe = ?'); values.push(timeframe); }
    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db.prepare(`SELECT market,instrument,dataset,timeframe,COUNT(*) AS partitionCount,SUM(row_count) AS rowCount,MIN(period_start) AS periodStart,MAX(period_end) AS periodEnd,MAX(published_at) AS latestPublishedAt,MAX(status) AS status FROM dataset_partitions ${where} GROUP BY market,instrument,dataset,timeframe ORDER BY market,instrument,timeframe`).all(...values) as Array<Record<string, unknown>>;
    const barCoverage = rows.map(row => ({ market: row.market as MarketId, instrument: String(row.instrument), dataset: String(row.dataset), timeframe: String(row.timeframe), partitionCount: Number(row.partitionCount), rowCount: Number(row.rowCount), periodStart: String(row.periodStart), periodEnd: String(row.periodEnd), latestPublishedAt: String(row.latestPublishedAt), status: row.status as DatasetStatus }));
    if ((market && market !== 'options') || (timeframe && timeframe !== 'snapshot')) return barCoverage;
    const optionRows = this.db.prepare(`SELECT market,instrument,COUNT(*) AS partitionCount,SUM(row_count) AS rowCount,MIN(trade_date) AS periodStart,MAX(trade_date) AS periodEnd,MAX(fetched_at) AS latestPublishedAt FROM options_chain_partitions WHERE market = ? ${instrument ? 'AND instrument = ?' : ''} GROUP BY market,instrument ORDER BY instrument`).all(...(instrument ? ['options', instrument] : ['options'])) as Array<Record<string, unknown>>;
    const optionCoverage: DataCoverage[] = optionRows.map(row => {
      const instrument = String(row.instrument);
      const snapshots = this.listOptionSnapshots({ market:'options', instrument });
      const unavailablePartitionCount = Number(row.partitionCount) - snapshots.length;
      const dates = snapshots.map(item=>item.tradeDate).sort();
      const times = snapshots.map(item=>item.fetchedAt).sort();
      return { market:'options', instrument, dataset:'options-chain-snapshots', timeframe:'snapshot',
        partitionCount:Number(row.partitionCount), rowCount:Number(row.rowCount),
        periodStart:String(row.periodStart), periodEnd:String(row.periodEnd), latestPublishedAt:String(row.latestPublishedAt), status:'committed',
        availablePartitionCount:snapshots.length, availableRowCount:snapshots.reduce((sum,item)=>sum+item.rowCount,0), unavailablePartitionCount,
        availablePeriodStart:dates[0] ?? null, availablePeriodEnd:dates.at(-1) ?? null, availableLatestPublishedAt:times.at(-1) ?? null,
        dataStatus:unavailablePartitionCount ? (snapshots.length ? 'partial':'unavailable'):'historical',
        reason:unavailablePartitionCount ? `${unavailablePartitionCount} 份历史快照损坏、缺失或未通过内容校验；目录登记不代表可用行情` : null,
      };
    });
    return timeframe === 'snapshot' ? optionCoverage : [...barCoverage, ...optionCoverage];
  }

  saveOptionsChainSnapshot(input: OptionsChainSnapshotInput) {
    if (input.market !== 'options') throw new Error('options snapshot market must be options');
    if (!/^(option:cboe:[A-Z0-9.]+|option:deribit:(BTC|ETH))$/i.test(input.instrument)) throw new Error('invalid options instrument identity');
    if (!['CBOE Delayed Quotes', 'Deribit Public API'].includes(input.source)) throw new Error('unsupported options provider');
    const isEquity = input.source === 'CBOE Delayed Quotes';
    if (isEquity !== (input.underlyingMarket === 'stocks') || (input.source === 'Deribit Public API' && input.underlyingMarket !== 'crypto')) throw new Error('options source and underlying market mismatch');
    if (input.snapshot?.source !== input.source || !input.snapshot?.asset || !Array.isArray(input.snapshot?.expiries)) throw new Error('options snapshot does not match an actual provider response');
    const fetchedAt = new Date(input.fetchedAt);
    if (!Number.isFinite(fetchedAt.getTime()) || new Date(input.snapshot.fetchedAt).getTime() !== fetchedAt.getTime()) throw new Error('options snapshot fetch time is invalid');
    const expectedAsset = input.instrument.split(':').at(-1)!.toUpperCase();
    if (String(input.snapshot.asset).toUpperCase() !== expectedAsset) throw new Error('options snapshot asset does not match instrument');
    const expectedSnapshotMarket = isEquity ? 'us_equity' : 'crypto';
    if (input.snapshot.market !== expectedSnapshotMarket) throw new Error('options snapshot underlying market does not match its source and instrument');
    validateOptionsChainIdentity(input.instrument, input.source, expectedAsset, input.snapshot.expiries);
    const timeZone = input.timezone || (isEquity ? 'America/New_York' : 'UTC');
    try { new Intl.DateTimeFormat('en', { timeZone }).format(fetchedAt); } catch { throw new Error('invalid options snapshot timezone'); }
    const tradeDate = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(fetchedAt);
    const rowCount = input.snapshot.expiries.reduce((sum: number, expiry: any) => sum + (Array.isArray(expiry?.rows) ? expiry.rows.length : 0), 0);
    if (!rowCount) throw new Error('empty provider options chain is not saved as a market snapshot');
    const snapshotHash = hash(input.snapshot);
    const dailyKey = `${input.market}:${input.instrument}:${input.source}:${tradeDate}:daily`;
    const id = input.mode === 'daily' ? `option_snapshot_${hash(dailyKey).slice(0, 24)}` : `option_snapshot_${hash(`${dailyKey}:${fetchedAt.toISOString()}:${snapshotHash}`).slice(0, 24)}`;
    const payload = { id, market: input.market, instrument: input.instrument, underlyingMarket: input.underlyingMarket, source: input.source, fetchedAt: fetchedAt.toISOString(), tradeDate, timezone: timeZone, mode: input.mode, rowCount, contentHash: snapshotHash, snapshot: input.snapshot };
    const serialized = `${stableJson(payload)}\n`;
    const bytes = Buffer.byteLength(serialized);
    assertStorageCapacity(this.lakeRoot,bytes);
    const diagnostics = this.getDiagnostics();
    if (diagnostics.usageBytes + bytes >= diagnostics.quotaBytes * 0.9) throw new Error('data lake reached the 90% storage stop threshold; options snapshot was not saved');
    const safeInstrument = input.instrument.replace(/[^A-Za-z0-9._-]/g, '_');
    const finalPath = path.join(this.lakeRoot, 'options-chain', tradeDate.slice(0, 4), tradeDate.slice(5, 7), safeInstrument, `${id}-${snapshotHash.slice(0, 12)}.json`);
    const stagingPath = path.join(this.lakeRoot, '.staging', `${id}-${crypto.randomUUID()}.tmp`);
    ensureDir(path.dirname(finalPath));
    fs.writeFileSync(stagingPath, serialized, { flag: 'wx' });
    const old = this.db.prepare('SELECT path FROM options_chain_partitions WHERE id = ?').get(id) as { path: string } | undefined;
    try {
      fs.renameSync(stagingPath, finalPath);
      this.db.prepare('INSERT OR REPLACE INTO options_chain_partitions (id,market,instrument,underlying_market,source,trade_date,fetched_at,mode,path,content_hash,row_count,size_bytes) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, input.market, input.instrument, input.underlyingMarket, input.source, tradeDate, fetchedAt.toISOString(), input.mode, finalPath, snapshotHash, rowCount, bytes);
      if (old?.path && old.path !== finalPath) fs.rmSync(old.path, { force: true });
    } catch (error) {
      fs.rmSync(stagingPath, { force: true });
      const referenced = this.db.prepare('SELECT 1 AS ok FROM options_chain_partitions WHERE path = ?').get(finalPath);
      if (!referenced) fs.rmSync(finalPath, { force: true });
      throw error;
    }
    return payload;
  }

  /** Internal recovery metadata; callers must never expose physical paths to HTTP clients. */
  optionSnapshotRecord(id:string):Record<string,any>|null {
    if(!/^option_snapshot_[a-f0-9]{24}$/.test(id))throw Error('快照ID无效');
    return this.db.prepare('SELECT id,path,market,instrument,source,trade_date AS tradeDate,fetched_at AS fetchedAt,underlying_market AS underlyingMarket,mode,content_hash AS contentHash,row_count AS rowCount,size_bytes AS sizeBytes FROM options_chain_partitions WHERE id=?').get(id) as Record<string,any> || null;
  }
  optionSnapshotMatches(id:string,bytes:Buffer):boolean {
    try{const row=this.optionSnapshotRecord(id);if(!row)return false;const content=JSON.parse(bytes.toString('utf8')),snapshot=content.snapshot;
      if(content.id!==row.id||content.contentHash!==row.contentHash||hash(snapshot)!==row.contentHash)return false;
      for(const key of ['market','instrument','source','underlyingMarket','fetchedAt','tradeDate','mode','rowCount'])if(content[key]!==row[key])return false;
      if(snapshot?.source!==row.source||String(snapshot?.asset).toUpperCase()!==row.instrument.split(':').at(-1).toUpperCase()||snapshot?.market!==(row.underlyingMarket==='stocks'?'us_equity':'crypto')||Date.parse(snapshot?.fetchedAt)!==Date.parse(row.fetchedAt)||!Array.isArray(snapshot?.expiries))return false;
      const count=snapshot.expiries.reduce((n:number,e:any)=>n+(Array.isArray(e?.rows)?e.rows.length:0),0);
      if(count!==row.rowCount||count<=0||!['CBOE Delayed Quotes','Deribit Public API'].includes(row.source))return false;
      validateOptionsChainIdentity(row.instrument,row.source,String(snapshot.asset).toUpperCase(),snapshot.expiries);return true;
    }catch{return false;}
  }
  optionCalendarEvidence(instrument:string,from:string,to:string) {
    const limit=48;
    const rows=this.db.prepare("SELECT id,path,source,trade_date AS day FROM options_chain_partitions WHERE market='options' AND instrument=? AND trade_date>=? AND trade_date<? ORDER BY trade_date DESC,fetched_at DESC,id LIMIT ?")
      .all(instrument,from,to,limit+1) as Array<{id:string;path:string;source:string;day:string}>;
    let remaining=32*1024*1024,scanLimited=rows.length>limit;
    const root=fs.realpathSync(this.lakeRoot)+path.sep;
    const records=rows.slice(0,limit).map(({id,path:file,source,day})=>{
      let verified=false;
      try{
        const real=fs.realpathSync(file),stat=fs.statSync(real);
        if(real.startsWith(root)&&stat.isFile()){
          if(stat.size>Math.min(16*1024*1024,remaining))scanLimited=true;
          else{remaining-=stat.size;verified=this.optionSnapshotMatches(id,fs.readFileSync(real));}
        }
      }catch{/* Missing or invalid bytes are not coverage. */}
      return {id,source,day,state:verified?'available' as const:'unverifiable' as const};
    });
    return {records,scanLimited};
  }
  optionSnapshotReference(id:string) {
    try{
      const row=this.optionSnapshotRecord(id);
      if(!row||row.market!=='options')return null;
      const root=fs.realpathSync(this.lakeRoot)+path.sep,real=fs.realpathSync(row.path),stat=fs.statSync(real);
      if(!real.startsWith(root)||!stat.isFile()||stat.size>16*1024*1024||!this.optionSnapshotMatches(id,fs.readFileSync(real)))return null;
      return {market:'options' as const,instrument:String(row.instrument),hash:String(row.contentHash),updatedAt:String(row.fetchedAt),
        summary:{tradeDate:String(row.tradeDate),rowCount:Number(row.rowCount),source:String(row.source)}};
    }catch{return null;}
  }
  listOptionSnapshots(input: { market: 'options'; instrument: string; from?: string; to?: string }) {
    if (input.market !== 'options' || !/^(option:cboe:[A-Z0-9.]+|option:deribit:(BTC|ETH))$/i.test(input.instrument)) throw new Error('invalid options market/instrument context');
    const clauses = ['market = ?', 'instrument = ?'];
    const values: unknown[] = ['options', input.instrument];
    if (input.from) { clauses.push('trade_date >= ?'); values.push(input.from); }
    if (input.to) { clauses.push('trade_date <= ?'); values.push(input.to); }
    const rows = this.db.prepare(`SELECT id,path,source,trade_date AS tradeDate,fetched_at AS fetchedAt,underlying_market AS underlyingMarket,mode,content_hash AS contentHash,row_count AS rowCount,size_bytes AS sizeBytes FROM options_chain_partitions WHERE ${clauses.join(' AND ')} ORDER BY fetched_at`).all(...values) as Array<Record<string, any>>;
    return rows.flatMap(row => {
      try {
        const content = JSON.parse(fs.readFileSync(String(row.path), 'utf8'));
        if (content.id !== row.id || content.contentHash !== row.contentHash || hash(content.snapshot) !== row.contentHash) return [];
        if (content.market !== 'options' || content.instrument !== input.instrument || content.source !== row.source ||
          content.underlyingMarket !== row.underlyingMarket || content.fetchedAt !== row.fetchedAt ||
          content.tradeDate !== row.tradeDate || content.mode !== row.mode || content.rowCount !== row.rowCount) return [];
        const snapshot = content.snapshot;
        if (snapshot?.source !== row.source || String(snapshot?.asset).toUpperCase() !== input.instrument.split(':').at(-1)!.toUpperCase() ||
          snapshot?.market !== (row.underlyingMarket === 'stocks' ? 'us_equity' : 'crypto') ||
          new Date(snapshot?.fetchedAt).getTime() !== new Date(row.fetchedAt).getTime() || !Array.isArray(snapshot?.expiries)) return [];
        const actualCount = snapshot.expiries.reduce((count:number,expiry:any)=>count+(Array.isArray(expiry?.rows)?expiry.rows.length:0),0);
        if (actualCount !== row.rowCount || actualCount <= 0) return [];
        const provider = row.source;
        if (provider !== 'CBOE Delayed Quotes' && provider !== 'Deribit Public API') return [];
        validateOptionsChainIdentity(input.instrument, provider, String(snapshot.asset).toUpperCase(), snapshot.expiries);
        return [{ id: String(row.id), market: 'options' as const, instrument: input.instrument, underlyingMarket: String(row.underlyingMarket), source: String(row.source), tradeDate: String(row.tradeDate), fetchedAt: String(row.fetchedAt), mode: String(row.mode), contentHash: String(row.contentHash), rowCount: Number(row.rowCount), snapshot: content.snapshot }];
      } catch { return []; }
    });
  }

  getOptionsSnapshotHealth(input: { market:'options'; instrument:string; from?:string; to?:string }) {
    const valid = this.listOptionSnapshots(input);
    const ids = new Set(valid.map(row=>row.id));
    const rows = this.db.prepare(`SELECT id,source,fetched_at AS fetchedAt FROM options_chain_partitions WHERE market=? AND instrument=? ${input.from?'AND trade_date>=?':''} ${input.to?'AND trade_date<=?':''} ORDER BY fetched_at`)
      .all('options',input.instrument,...(input.from?[input.from]:[]),...(input.to?[input.to]:[])) as Array<{id:string;source:string;fetchedAt:string}>;
    const failures = rows.filter(row=>!ids.has(row.id)).map(row=>({...row,dataStatus:'unavailable',reason:'历史快照损坏、缺失或内容Hash校验失败；原始证据保留，未作为可用行情读取'}));
    return {market:'options',instrument:input.instrument,validCount:valid.length,unavailableCount:failures.length,failures,
      dataStatus:failures.length?(valid.length?'partial':'unavailable'):(valid.length?'historical':'empty'),
      reason:failures.length?`${failures.length} 份历史快照损坏或未通过内容校验，已逻辑隔离；只返回 ${valid.length} 份通过校验的快照`:null};
  }

  /** Same-contract public quote observations, never reconstructed exchange history. */
  async stageContractMetrics(snapshot: Record<string, any>): Promise<DatasetPartition> {
    const match=String(snapshot.instrument).match(/^crypto:(gateio|gateio-delivery):([A-Z0-9]+_USDT(?:_\d{8})?)$/);
    if(snapshot.market!=='crypto'||!match||(match[1]==='gateio-delivery')!==/_\d{8}$/.test(match[2]))throw Error('合约历史市场或身份无效');
    const source='https://api.gateio.ws/api/v4/'+(match[1]==='gateio'?'futures':'delivery')+'/usdt/contracts/'+match[2];
    if(snapshot.sections?.quote?.source!==source||snapshot.sections.quote.dataStatus!=='delayed'||!['delayed','partial'].includes(snapshot.dataStatus))throw Error('合约历史来源或报价状态不可核验');
    if(snapshot.series?.openInterest?.unit!=='USDT'||snapshot.series?.basis?.unit!=='%')throw Error('合约历史字段单位缺失或不匹配');
    const at=Date.parse(snapshot.retrievedAt),sourceTime=snapshot.sourceTime==null?null:Date.parse(snapshot.sourceTime);
    if(!Number.isFinite(at)||at>Date.now()+5000||sourceTime!==null&&(!Number.isFinite(sourceTime)||sourceTime>at))throw Error('合约历史时间无效或来自未来');
    const openInterestUsd=snapshot.quote?.openInterestUsd??null,basisPct=snapshot.quote?.basisPct??null;
    if(openInterestUsd!==null&&(!Number.isFinite(openInterestUsd)||openInterestUsd<0)||basisPct!==null&&!Number.isFinite(basisPct)||openInterestUsd===null&&basisPct===null)throw Error('合约历史字段无效或缺失');
    const priceFields=['lastPrice','markPrice','indexPrice'] as const;
    if(priceFields.some(key=>snapshot.quote?.[key]!=null&&(typeof snapshot.quote[key]!=='number'||!Number.isFinite(snapshot.quote[key])||snapshot.quote[key]<=0)))throw Error('来源合约报价价格无效，未归档猜测价格');
    const quoteJson=priceFields.some(key=>snapshot.quote?.[key]!=null)?JSON.stringify({currency:'USDT',lastPrice:snapshot.quote?.lastPrice??null,markPrice:snapshot.quote?.markPrice??null,indexPrice:snapshot.quote?.indexPrice??null}):null;
    const previous=this.db.prepare("SELECT * FROM dataset_partitions WHERE market='crypto' AND dataset='contract-metrics' AND instrument=? AND status='committed' ORDER BY fetched_at DESC LIMIT 1").get(snapshot.instrument) as any;
    if(previous&&at<Date.parse(previous.fetched_at)+300000)return this.listPartitions().find(row=>row.id===previous.id)!;
    const rules=snapshot.contractRules;
    if(rules&&((rules.multiplier!=null&&(!Number.isFinite(rules.multiplier)||rules.multiplier<=0))||(rules.fundingIntervalSeconds!=null&&(!Number.isFinite(rules.fundingIntervalSeconds)||rules.fundingIntervalSeconds<=0))||rules.settlementCurrency!=='USDT'||(rules.inDelisting!=null&&typeof rules.inDelisting!=='boolean')||(rules.status!=null&&(typeof rules.status!=='string'||rules.status.length>80))))throw Error('来源合约规则字段无效，未归档猜测值');
    if(rules&&((rules.leverageMax!=null&&(typeof rules.leverageMax!=='number'||!Number.isFinite(rules.leverageMax)||rules.leverageMax<=0))||(rules.maintenanceRate!=null&&(typeof rules.maintenanceRate!=='number'||!Number.isFinite(rules.maintenanceRate)||rules.maintenanceRate<0||rules.maintenanceRate>=1))||(rules.takerFeeRate!=null&&(typeof rules.takerFeeRate!=='number'||!Number.isFinite(rules.takerFeeRate)||rules.takerFeeRate<0||rules.takerFeeRate>.1))))throw Error('来源杠杆/保证金/费率字段无效');
    const rulesJson=rules?JSON.stringify({multiplier:rules.multiplier??null,fundingIntervalSeconds:rules.fundingIntervalSeconds??null,settlementCurrency:rules.settlementCurrency,inDelisting:rules.inDelisting??null,status:rules.status??null,leverageMax:rules.leverageMax??null,maintenanceRate:rules.maintenanceRate??null,takerFeeRate:rules.takerFeeRate??null}):null;
    const row={market:'crypto',instrument:snapshot.instrument,source,retrievedAt:new Date(at).toISOString(),sourceTime:sourceTime===null?null:new Date(sourceTime).toISOString(),openInterestUsd,basisPct,openInterestUnit:'USDT',basisUnit:'%',rulesJson,...(quoteJson?{quoteJson}:{})};
    const contentHash=hash(row),id='contract_metrics_'+contentHash.slice(0,24),manifestId='manifest_'+id;
    const target=path.join(this.lakeRoot,'crypto','contract-metrics',match[1],match[2],String(new Date(at).getUTCFullYear()),String(new Date(at).getUTCMonth()+1).padStart(2,'0'),contentHash+'.parquet');
    const stage=path.join(this.lakeRoot,'.staging',id+'-'+crypto.randomUUID()+'.tmp');
    if(this.getDiagnostics().quotaState==='blocked')throw Error('数据湖达到90%容量停止线，未归档新快照');
    assertStorageCapacity(this.lakeRoot,1024*1024);
    ensureDir(path.dirname(target));
    const instance=await DuckDBInstance.create(':memory:',{memory_limit:'512MB',threads:'1'}),connection=await instance.connect();
    try{
      await connection.run('CREATE TABLE metrics (market VARCHAR,instrument VARCHAR,source VARCHAR,retrievedAt VARCHAR,sourceTime VARCHAR,openInterestUsd DOUBLE,basisPct DOUBLE,openInterestUnit VARCHAR,basisUnit VARCHAR,rulesJson VARCHAR'+(quoteJson?',quoteJson VARCHAR':'')+')');
      const appender=await connection.createAppender('metrics');
      for(const value of [row.market,row.instrument,row.source,row.retrievedAt,row.sourceTime]){if(value===null)appender.appendNull();else appender.appendVarchar(value);}
      for(const value of [openInterestUsd,basisPct]){if(value===null)appender.appendNull();else appender.appendDouble(value);}
      appender.appendVarchar(row.openInterestUnit);appender.appendVarchar(row.basisUnit);
      if(rulesJson===null)appender.appendNull();else appender.appendVarchar(rulesJson);
      if(quoteJson)appender.appendVarchar(quoteJson);
      appender.endRow();appender.closeSync();await connection.run(`COPY metrics TO '${sqlPath(stage)}' (FORMAT PARQUET,COMPRESSION ZSTD)`);
      const diagnostics=this.getDiagnostics();if(diagnostics.usageBytes+fs.statSync(stage).size>=diagnostics.quotaBytes*.9)throw Error('数据湖容量不足，未发布合约历史分区');
      fs.renameSync(stage,target);
      const partition:DatasetPartition={id,manifestId,path:target,dataset:'contract-metrics',market:'crypto',instrument:row.instrument,timeframe:'snapshot-5m',periodStart:row.retrievedAt,periodEnd:row.retrievedAt,publishedAt:row.retrievedAt,fetchedAt:row.retrievedAt,rowCount:1,status:'committed',contentHash};
      this.db.transaction(()=>{
        this.db.prepare('INSERT OR IGNORE INTO dataset_manifests (id,dataset,market,source,field_version,timezone,adjustment,created_at,content_hash) VALUES (?,?,?,?,?,?,?,?,?)').run(manifestId,'contract-metrics','crypto',source,quoteJson?'contract-metrics-v3-quotes':'contract-metrics-v2-units','UTC','not-applicable',row.retrievedAt,contentHash);
        this.db.prepare('INSERT OR IGNORE INTO dataset_partitions (id,manifest_id,path,dataset,market,instrument,timeframe,period_start,period_end,published_at,fetched_at,row_count,status,content_hash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,manifestId,target,'contract-metrics','crypto',row.instrument,'snapshot-5m',row.retrievedAt,row.retrievedAt,row.retrievedAt,row.retrievedAt,1,'committed',contentHash);
      })();return partition;
    }catch(error){if(fs.existsSync(target)&&!this.db.prepare('SELECT 1 FROM dataset_partitions WHERE path=?').get(target))fs.rmSync(target,{force:true});throw error;
    }finally{connection.closeSync();instance.closeSync();fs.rmSync(stage,{force:true});}
  }

  async queryContractMetrics(input:{market:string;instrument:string;asOf?:string;from?:string;to?:string;before?:string;limit?:number}) {
    if(input.market!=='crypto'||!/^crypto:(gateio|gateio-delivery):[A-Z0-9]+_USDT(?:_\d{8})?$/.test(input.instrument))throw Error('合约历史市场或身份无效');
    const ends=[input.asOf,input.to,input.before].filter(Boolean).map(value=>Date.parse(value!));
    if(ends.some(value=>!Number.isFinite(value)))throw Error('历史查询时间区间无效');
    const before=Math.min(Date.now(),...ends.map((value,index)=>[input.asOf,input.to,input.before].filter(Boolean)[index]===input.before&&input.before?value-1:value)),after=input.from?Date.parse(input.from):-Infinity;
    if(!Number.isFinite(before)||Number.isNaN(after)||after>before)throw Error('历史查询时间区间无效');
    const limit=input.limit??1000;if(!Number.isInteger(limit)||limit<1||limit>2000)throw Error('历史记录上限必须为1–2000');
    const partitions=this.listPartitions().filter(p=>p.dataset==='contract-metrics'&&p.market==='crypto'&&p.instrument===input.instrument&&p.status==='committed'&&Date.parse(p.fetchedAt)<=before&&Date.parse(p.fetchedAt)>=after).sort((a,b)=>a.fetchedAt.localeCompare(b.fetchedAt));
    const selected=partitions.slice(-limit),rows:Array<Record<string,any>>=[],failures:string[]=[];
    const instance=await DuckDBInstance.create(':memory:',{memory_limit:'512MB',threads:'1'}),connection=await instance.connect();
    try{for(const partition of selected){try{
      const result=await connection.runAndReadAll(`SELECT * FROM read_parquet('${sqlPath(partition.path)}')`);const data=result.getRowObjectsJS();
      if(data.length!==1||hash(data[0])!==partition.contentHash)throw Error('分区Hash不一致');
      rows.push({...data[0],units:{openInterestUsd:data[0].openInterestUnit,basisPct:data[0].basisUnit},evidenceRef:partition.id,contentHash:partition.contentHash});
    }catch{failures.push(partition.id+': 文件缺失或Hash校验失败');}}}finally{connection.closeSync();instance.closeSync();}
    return {market:'crypto',instrument:input.instrument,rows,units:{openInterestUsd:'USDT',basisPct:'%'},fieldVersion:'contract-metrics-v2-units',timeBasis:'retrievedAt',source:'Gate public API · 同合约归档快照',dataStatus:failures.length?'partial':rows.length?'historical':'empty',reason:failures.length?failures.join('；'):rows.length?'抓取时点记录，非交易所历史；缺口不插值':'尚无本合约真实归档快照；不回填推测历史',coverage:{from:rows[0]?.retrievedAt??null,to:rows.at(-1)?.retrievedAt??null,records:rows.length},hasEarlier:partitions.length>selected.length,nextBefore:selected[0]?.fetchedAt??null};
  }

  listPartitions(): DatasetPartition[] {
    return (this.db.prepare('SELECT id, manifest_id AS manifestId, path, dataset, market, instrument, timeframe, period_start AS periodStart, period_end AS periodEnd, published_at AS publishedAt, fetched_at AS fetchedAt, row_count AS rowCount, status, content_hash AS contentHash FROM dataset_partitions ORDER BY published_at').all() as Array<Record<string, any>>).map((row): DatasetPartition => ({
      id: String(row.id), manifestId: String(row.manifestId), path: String(row.path), dataset: String(row.dataset), market: row.market as MarketId, instrument: String(row.instrument), timeframe: String(row.timeframe), periodStart: String(row.periodStart), periodEnd: String(row.periodEnd), publishedAt: String(row.publishedAt), fetchedAt: String(row.fetchedAt), rowCount: Number(row.rowCount), status: row.status as DatasetStatus, contentHash: String(row.contentHash),
    }));
  }

  /** Public-to-owner metadata projection only. Never expose the filesystem path or infer old units. */
  listPartitionEvidence(market:MarketId,instrument:string,timeframe:string){
    if(!MARKET_IDS.includes(market)||!instrument||instrument.length>220||!/^[A-Za-z0-9]{1,12}$/.test(timeframe))throw Error('分区范围无效');
    const rows=this.db.prepare('SELECT p.id,p.market,p.instrument,p.timeframe,p.content_hash AS contentHash,p.published_at AS publishedAt,p.fetched_at AS fetchedAt,p.status,p.period_start AS periodStart,p.period_end AS periodEnd,p.row_count AS rowCount,m.source,m.timezone,m.adjustment,m.field_version AS fieldVersion,q.report FROM dataset_partitions p JOIN dataset_manifests m ON p.manifest_id=m.id LEFT JOIN data_quality_reports q ON q.partition_id=p.id WHERE p.market=? AND p.instrument=? AND p.timeframe=? ORDER BY p.published_at DESC LIMIT 200').all(market,instrument,timeframe) as Array<Record<string,any>>;
    return rows.map(row=>{let qualityValid=false;try{qualityValid=JSON.parse(row.report)?.valid===true;}catch{}return {id:String(row.id),market,instrument:String(row.instrument),timeframe:String(row.timeframe),contentHash:String(row.contentHash),publishedAt:String(row.publishedAt),fetchedAt:String(row.fetchedAt),status:String(row.status),periodStart:String(row.periodStart),periodEnd:String(row.periodEnd),rowCount:Number(row.rowCount),source:String(row.source),timezone:String(row.timezone),adjustment:String(row.adjustment),fieldVersion:String(row.fieldVersion),qualityValid,units:{},unitsReason:'历史分区未固定字段单位，保持未知，不根据市场或当前Provider契约回填。'};});
  }

  listQuality(market?: MarketId, instrument?: string): Array<{ partitionId: string; report: DataQualityReport }> {
    const rows = (market && instrument
      ? this.db.prepare('SELECT q.partition_id AS partitionId, q.report FROM data_quality_reports q JOIN dataset_partitions p ON p.id = q.partition_id WHERE p.market = ? AND p.instrument = ? ORDER BY q.checked_at DESC').all(market, instrument)
      : market
        ? this.db.prepare('SELECT q.partition_id AS partitionId, q.report FROM data_quality_reports q JOIN dataset_partitions p ON p.id = q.partition_id WHERE p.market = ? ORDER BY q.checked_at DESC').all(market)
        : this.db.prepare('SELECT partition_id AS partitionId, report FROM data_quality_reports ORDER BY checked_at DESC').all()) as Array<{ partitionId: string; report: string }>;
    return rows.map(row => ({ partitionId: row.partitionId, report: JSON.parse(row.report) as DataQualityReport }));
  }

  getDiagnostics(options: { quotaBytes?: number; warningPercent?: number; stopPercent?: number } = {}): DataLakeDiagnostics {
    const partitions = this.listPartitions();
    const optionPartitions = this.db.prepare('SELECT market,source,size_bytes AS sizeBytes,path FROM options_chain_partitions').all() as Array<{ market: MarketId; source: string; sizeBytes: number; path: string }>;
    const byMarket: Record<MarketId, number> = { stocks: 0, options: 0, crypto: 0, prediction: 0 };
    const byDataset: Record<string, number> = {};
    let usageBytes = 0;
    for (const partition of partitions) {
      if (MARKET_IDS.includes(partition.market)) byMarket[partition.market] += 1;
      byDataset[partition.dataset] = (byDataset[partition.dataset] || 0) + 1;
      try { usageBytes += fs.statSync(partition.path).size; } catch { /* catalog rows can outlive a removed local file */ }
    }
    for (const partition of optionPartitions) {
      if (fs.existsSync(partition.path)) usageBytes += Number(partition.sizeBytes || 0);
      byMarket.options += 1;
      byDataset['options-chain-snapshots'] = (byDataset['options-chain-snapshots'] || 0) + 1;
    }
    let stagingFileCount = 0;
    try { stagingFileCount = fs.readdirSync(path.join(this.lakeRoot, '.staging'), { withFileTypes: true }).filter(item => item.isFile()).length; } catch { /* the constructor normally creates it */ }
    const backfills: Record<DataBackfillJob['status'], number> = { queued: 0, running: 0, paused: 0, succeeded: 0, failed: 0, cancelled: 0 };
    for (const job of this.listBackfills()) backfills[job.status] += 1;
    const quotaBytes = Math.max(1, Number(options.quotaBytes ?? process.env.MONEYMONEY_DATA_LAKE_MAX_BYTES ?? 8 * 1024 ** 3));
    const usagePercent = usageBytes / quotaBytes * 100;
    const warningPercent = Number(options.warningPercent ?? 70);
    const stopPercent = Number(options.stopPercent ?? 90);
    const quotaState = usagePercent >= stopPercent ? 'blocked' : usagePercent >= warningPercent ? 'warning' : 'ok';
    return { root: this.lakeRoot, generatedAt: new Date().toISOString(), usageBytes, quotaBytes, usagePercent, quotaState, filesystem:inspectStorageCapacity(this.lakeRoot), partitionCount: partitions.length + optionPartitions.length, stagingFileCount, byMarket, byDataset, backfills };
  }

  claimNextBackfill(owner = '', leaseMs = 5 * 60 * 1000): DataBackfillJob | null {
    const transaction = this.db.transaction(() => {
      if (this.db.prepare('SELECT id FROM data_backfill_jobs WHERE status = ? LIMIT 1').get('running')) return null;
      const row = this.db.prepare('SELECT id,market,dataset,instrument,timeframe,from_at AS "from",to_at AS "to",status,reason,created_at AS createdAt,updated_at AS updatedAt,lease_owner AS leaseOwner,lease_expires_at AS leaseExpiresAt,checkpoint FROM data_backfill_jobs WHERE status = ? ORDER BY created_at ASC LIMIT 1').get('queued') as Record<string, any> | undefined;
      if (!row) return null;
      const now = new Date().toISOString();
      const leaseOwner = String(owner || '').trim() || null;
      const leaseExpiresAt = leaseOwner ? new Date(Date.now() + Math.max(1_000, leaseMs)).toISOString() : null;
      const updated = this.db.prepare('UPDATE data_backfill_jobs SET status = ?, reason = ?, updated_at = ?, lease_owner = ?, lease_expires_at = ? WHERE id = ? AND status = ?').run('running', 'Worker 已领取，正在读取免费数据源', now, leaseOwner, leaseExpiresAt, row.id, 'queued');
      if (updated.changes !== 1) return null;
      return { ...row, status: 'running', reason: 'Worker 已领取，正在读取免费数据源', updatedAt: now, leaseOwner: leaseOwner || undefined, leaseExpiresAt: leaseExpiresAt || undefined, checkpoint: parseCheckpoint(row.checkpoint), market: row.market as MarketId } as DataBackfillJob;
    });
    return transaction() as DataBackfillJob | null;
  }

  heartbeatBackfill(id: string, owner: string, checkpoint?: Partial<BackfillCheckpoint>, leaseMs = 5 * 60 * 1000): DataBackfillJob | null {
    const current = this.getBackfill(id);
    if (!current || current.status !== 'running' || current.leaseOwner !== owner || !current.leaseExpiresAt || Date.parse(current.leaseExpiresAt) <= Date.now()) return null;
    const nextCheckpoint: BackfillCheckpoint = { ...current.checkpoint, ...checkpoint, rowsWritten: Number(checkpoint?.rowsWritten ?? current.checkpoint.rowsWritten), partitionsCommitted: Number(checkpoint?.partitionsCommitted ?? current.checkpoint.partitionsCommitted) };
    const now = new Date().toISOString();
    const leaseExpiresAt = new Date(Date.now() + Math.max(1_000, leaseMs)).toISOString();
    const result = this.db.prepare('UPDATE data_backfill_jobs SET updated_at = ?, lease_expires_at = ?, checkpoint = ? WHERE id = ? AND status = ? AND lease_owner = ?').run(now, leaseExpiresAt, JSON.stringify(nextCheckpoint), id, 'running', owner);
    return result.changes === 1 ? this.getBackfill(id) : null;
  }

  updateBackfill(id: string, status: DataBackfillJob['status'], reason?: string, owner?: string): DataBackfillJob | null {
    const now = new Date().toISOString();
    if (owner) {
      const current = this.getBackfill(id);
      if (!current || current.status !== 'running' || current.leaseOwner !== owner || !current.leaseExpiresAt || Date.parse(current.leaseExpiresAt) <= Date.now()) return current;
    }
    const terminal = ['succeeded', 'failed', 'cancelled'].includes(status);
    const query = owner
      ? 'UPDATE data_backfill_jobs SET status = ?, reason = ?, updated_at = ?, lease_owner = ?, lease_expires_at = ? WHERE id = ? AND (? IS NULL OR lease_owner = ?) AND status = \'running\''
      : 'UPDATE data_backfill_jobs SET status = ?, reason = ?, updated_at = ?, lease_owner = ?, lease_expires_at = ? WHERE id = ?';
    const args = owner
      ? [status, reason || null, now, terminal ? null : owner, terminal ? null : new Date(Date.now() + 5 * 60 * 1000).toISOString(), id, owner, owner]
      : [status, reason || null, now, terminal ? null : null, terminal ? null : null, id];
    this.db.prepare(query).run(...args);
    return this.getBackfill(id);
  }

  controlBackfill(id: string, action: 'pause' | 'resume' | 'cancel'): DataBackfillJob {
    return this.db.transaction(() => {
      const job = this.getBackfill(id);
      if (!job) throw new Error('回补任务不存在');
      const allowed = action === 'pause' ? ['queued', 'running'] : action === 'resume' ? ['paused'] : action === 'cancel' ? ['queued', 'running', 'paused'] : [];
      if (!allowed.includes(job.status)) throw new Error('当前任务状态不允许此操作或恢复');
      const status = action === 'pause' ? 'paused' : action === 'resume' ? 'queued' : 'cancelled';
      this.db.prepare('UPDATE data_backfill_jobs SET status=?,reason=?,updated_at=?,lease_owner=NULL,lease_expires_at=NULL WHERE id=?').run(status, {pause:'管理员暂停；已提交分区和检查点保留',resume:'管理员恢复；等待新租约从检查点继续',cancel:'管理员取消；已提交历史保留'}[action], new Date().toISOString(), id);
      return this.getBackfill(id)!;
    })();
  }

  recoverStaleBackfills(staleAfterMs = 10 * 60 * 1000): number {
    const cutoff = new Date(Date.now() - Math.max(0, staleAfterMs)).toISOString();
    const now = new Date().toISOString();
    const result = this.db.prepare('UPDATE data_backfill_jobs SET status = ?, reason = ?, updated_at = ?, lease_owner = NULL, lease_expires_at = NULL WHERE status = ? AND ((lease_expires_at IS NOT NULL AND lease_expires_at < ?) OR (lease_expires_at IS NULL AND updated_at < ?))').run('queued', '检测到上次 Worker 中断，已重新排队', now, 'running', now, cutoff);
    return Number(result.changes || 0);
  }

  listBackfills(): DataBackfillJob[] {
    const rows = this.db.prepare('SELECT id,market,dataset,instrument,timeframe,from_at AS "from",to_at AS "to",status,reason,created_at AS createdAt,updated_at AS updatedAt,lease_owner AS leaseOwner,lease_expires_at AS leaseExpiresAt,checkpoint FROM data_backfill_jobs ORDER BY created_at DESC').all() as Array<Record<string, any>>;
    return rows.map(row => ({ ...row, leaseOwner: row.leaseOwner || undefined, leaseExpiresAt: row.leaseExpiresAt || undefined, checkpoint: parseCheckpoint(row.checkpoint), market: row.market as MarketId } as DataBackfillJob));
  }

  createBackfill(input: { market: MarketId; dataset: string; instrument: string; timeframe: string; from: string; to: string; requestId?: string }): DataBackfillJob {
    if (!MARKET_IDS.includes(input.market)) throw new Error('invalid market');
    validateInstrument(input.market, input.instrument);
    if (!input.dataset || !input.timeframe || !Number.isFinite(Date.parse(input.from)) || !Number.isFinite(Date.parse(input.to)) || Date.parse(input.from) >= Date.parse(input.to)) throw new Error('invalid backfill range');
    if (input.requestId !== undefined && !/^[a-zA-Z0-9_-]{1,100}$/.test(input.requestId)) throw new Error('无效采集请求身份');
    return this.db.transaction(() => {
    const requestedId = input.requestId ? `backfill_plan_${crypto.createHash('sha256').update(input.requestId).digest('hex')}` : undefined;
    if (requestedId) {
      const prior = this.getBackfill(requestedId);
      if (prior) {
        if (['market','dataset','instrument','timeframe','from','to'].some(key => prior[key as keyof DataBackfillJob] !== input[key as keyof typeof input])) throw new Error('采集请求身份与原范围冲突');
        return prior;
      }
    }
    const existing=!requestedId ? this.db.prepare("SELECT id FROM data_backfill_jobs WHERE market=? AND dataset=? AND instrument=? AND timeframe=? AND from_at=? AND to_at=? AND status IN ('queued','running','paused') ORDER BY created_at DESC LIMIT 1").get(input.market,input.dataset,input.instrument,input.timeframe,input.from,input.to) as {id:string}|undefined : undefined;
    if(existing)return this.getBackfill(existing.id)!;
    const queue=this.db.prepare("SELECT COUNT(*) AS count FROM data_backfill_jobs WHERE status IN ('queued','running','paused')").get() as {count:number};
    if(queue.count>=16)throw new Error('回补任务预算已满（最多16个待完成任务），请等待当前任务或取消不需要的任务');
    const now = new Date().toISOString();
    const job: DataBackfillJob = { id: requestedId || `backfill_${crypto.randomUUID()}`, market:input.market,dataset:input.dataset,instrument:input.instrument,timeframe:input.timeframe,from:input.from,to:input.to, status: 'queued', reason: '已登记，等待单并发数据 Worker 按 Provider 契约执行', createdAt: now, updatedAt: now, checkpoint: { rowsWritten: 0, partitionsCommitted: 0 } };
    this.db.prepare('INSERT INTO data_backfill_jobs (id,market,dataset,instrument,timeframe,from_at,to_at,status,reason,created_at,updated_at,lease_owner,lease_expires_at,checkpoint) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(job.id, job.market, job.dataset, job.instrument, job.timeframe, job.from, job.to, job.status, job.reason, job.createdAt, job.updatedAt, null, null, JSON.stringify(job.checkpoint));
    return job;
    })();
  }

  getBackfill(id: string): DataBackfillJob | null {
    const row = this.db.prepare('SELECT id,market,dataset,instrument,timeframe,from_at AS "from",to_at AS "to",status,reason,created_at AS createdAt,updated_at AS updatedAt,lease_owner AS leaseOwner,lease_expires_at AS leaseExpiresAt,checkpoint FROM data_backfill_jobs WHERE id = ?').get(id) as Record<string, any> | undefined;
    return row ? { ...row, leaseOwner: row.leaseOwner || undefined, leaseExpiresAt: row.leaseExpiresAt || undefined, checkpoint: parseCheckpoint(row.checkpoint), market: row.market as MarketId } as DataBackfillJob : null;
  }

  close(): void { this.db.close(); }
}

export const dataLakeCatalog = new DataLakeCatalog();
