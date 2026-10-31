import type { DataLakeCatalog, PointInTimeSnapshot } from '../storage/data-lake';

type Market = 'stocks' | 'crypto';
type Input = { market: Market; instruments: string[]; currency: string; cutoff: string };
type Ref = { instrument: string; id: string; contentHash: string; asOf: string; adjustment: string; source: string | null };
type Result = { dataStatus: 'historical' | 'unavailable'; instruments: string[]; currency: string; samples: number; covariance: number[][]; windowStart: string | null; windowEnd: string | null; refs: Ref[]; reason: string };
type Catalog = Pick<DataLakeCatalog, 'resolveInstrument' | 'listSnapshots' | 'readSnapshotBarsExact'>;

/** Compute risk solely from saved, file-verified daily snapshots; this does not create a snapshot. */
export async function loadOptimizerHistory(catalog: Catalog, input: Input): Promise<Result> {
  const missing = (reason: string): Result => ({ dataStatus: 'unavailable', instruments: input.instruments, currency: input.currency, samples: 0, covariance: [], windowStart: null, windowEnd: null, refs: [], reason });
  const cutoff = Date.parse(input.cutoff);
  if (!['stocks','crypto'].includes(input.market) || !Number.isFinite(cutoff) || cutoff > Date.now() || !/^[A-Z]{3,8}$/.test(input.currency)
    || !input.instruments.length || input.instruments.length > 20 || new Set(input.instruments).size !== input.instruments.length) return missing('历史风险时间、市场、币种或标的无效。');

  const dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone: input.market === 'stocks' ? 'America/New_York' : 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' });
  const allReturns: Array<Map<string, number>> = [], refs: Ref[] = [];
  let commonAdjustment: string | null = null;
  for (const instrument of input.instruments) {
    try {
      const identity = catalog.resolveInstrument(input.market, instrument);
      if (!identity || identity.id !== instrument) return missing(`${instrument} 的标的身份未核验。`);
      const snapshot: PointInTimeSnapshot | undefined = catalog.listSnapshots({ market: input.market, instrument: identity.symbol, timeframe: '1d', limit: 200 })
        .find(item => item.dataset === 'bars' && Number.isFinite(Date.parse(item.asOf)) && Date.parse(item.asOf) <= cutoff);
      if (!snapshot) return missing(`${instrument} 缺少观察时点前的已保存日线快照。`);
      const history = await catalog.readSnapshotBarsExact(snapshot);
      if (history.dataStatus !== 'historical' || history.snapshot.id !== snapshot.id || history.snapshot.contentHash !== snapshot.contentHash) return missing(`${instrument} 的快照无法校验。`);
      if (input.market === 'crypto' && (identity.venue !== 'binance' || !history.source || history.source.split(',').some(source => !/^binance(?:$|[\s:_-])/i.test(source.trim())))) return missing(`${instrument} 的快照来源不能核验对应交易所。`);
      if (history.currency !== input.currency) return missing(`${instrument} 的快照币种缺失或不一致。`);
      if (!history.publishedAt || !history.serverFetchedAt || !Number.isFinite(Date.parse(history.publishedAt)) || !Number.isFinite(Date.parse(history.serverFetchedAt))
        || Date.parse(history.publishedAt) > cutoff || Date.parse(history.serverFetchedAt) > cutoff) return missing(`${instrument} 缺少观察时点前的发布或抓取证据。`);
      const allowed = input.market === 'stocks' ? ['adjusted','split-adjusted','total-return-adjusted'] : ['adjusted','unadjusted'];
      if (!allowed.includes(history.adjustment) || (commonAdjustment !== null && commonAdjustment !== history.adjustment)) return missing(`${instrument} 的复权口径未知或与其他标的不一致。`);
      commonAdjustment = history.adjustment;
      const days = new Map<string, { at: number; close: number }>();
      for (const row of history.rows) {
        const at = row.timestamp instanceof Date ? row.timestamp.getTime() : Date.parse(String(row.timestamp));
        const close = Number(row.close);
        if (!Number.isFinite(at) || at > cutoff || !Number.isFinite(close) || close <= 0) return missing(`${instrument} 的快照包含无效价格或时间。`);
        const day = dateFormatter.format(new Date(at)), previous = days.get(day);
        if (previous && (previous.at !== at || previous.close !== close)) return missing(`${instrument} 的同一天价格存在冲突。`);
        days.set(day, { at, close });
      }
      const ordered = [...days].sort(([a],[b]) => a.localeCompare(b)), returns = new Map<string, number>();
      for (let i = 1; i < ordered.length; i++) {
        const [prior, old] = ordered[i-1], [current, next] = ordered[i];
        const gap = (Date.parse(current+'T00:00:00Z') - Date.parse(prior+'T00:00:00Z')) / 86400000;
        // Skip missing intervals; do not label a multi-day data gap as a daily return.
        if (gap < 1 || gap > (input.market === 'stocks' ? 4 : 1)) continue;
        const value = next.close / old.close - 1;
        if (!Number.isFinite(value)) return missing(`${instrument} 的收益超出数值范围。`);
        returns.set(`${prior}/${current}`, value);
      }
      allReturns.push(returns);
      refs.push({ instrument, id: snapshot.id, contentHash: snapshot.contentHash, asOf: snapshot.asOf, adjustment: history.adjustment, source: history.source });
    } catch {
      return missing(`${instrument} 的已保存快照或文件 Hash 校验失败。`);
    }
  }
  const intervals = [...allReturns[0].keys()].filter(key => allReturns.every(values => values.has(key))).sort().slice(-365);
  if (intervals.length < 60) return missing(`日收益区间对齐后仅 ${intervals.length} 个样本，至少需要 60 个。`);
  const series = allReturns.map(values => intervals.map(key => values.get(key)!));
  const means = series.map(values => values.reduce((sum,value) => sum + value, 0) / values.length);
  const covariance = series.map((left,i) => series.map((right,j) => left.reduce((sum,value,k) => sum + (value-means[i])*(right[k]-means[j]),0)/(intervals.length-1)));
  if (covariance.some(row => row.some(value => !Number.isFinite(value)))) return missing('历史协方差超出数值范围。');
  return { dataStatus:'historical', instruments:input.instruments, currency:input.currency, samples:intervals.length, covariance, windowStart:intervals[0].split('/')[0], windowEnd:intervals.at(-1)!.split('/')[1], refs, reason:'仅使用同币种、同复权口径且已校验的共同日收益区间；不插补缺口。' };
}
