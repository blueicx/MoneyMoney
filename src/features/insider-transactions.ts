/**
 * SEC EDGAR insider-transaction radar.
 *
 * Uses official keyless Form 4 filings to summarize recent buying and selling
 * by directors, officers, and 10% owners. This is contextual research data,
 * not a standalone trading trigger.
 */

export interface InsiderTrade {
  filedAt: string;
  transactionDate: string;
  ownerName: string;
  ownerTitleZh: string;
  action: 'BUY' | 'SELL' | 'OTHER';
  code: string;
  shares: number;
  priceUsd: number;
  valueUsd: number;
  plan10b5: boolean;
  securityType?: 'stock' | 'derivative';
  securityTitle?: string;
  underlyingSecurityTitle?: string;
  transactionNatureZh?: string;
  sourceUrl?: string;
}

export interface InsiderRadarResult {
  symbol: string;
  cik: string;
  companyName: string;
  updatedAt: string;
  windowDays: number;
  scannedFilings: number;
  successfulFilings: number;
  failedFilings: number;
  dataStatus: 'live' | 'partial' | 'empty' | 'unavailable';
  reason: string | null;
  transactions: InsiderTrade[];
  derivativeTransactions?: number;
  ownerCount: number;
  buyCount: number;
  sellCount: number;
  buyValueUsd: number;
  sellValueUsd: number;
  netValueUsd: number;
  planSellRatio: number;
  confidence: number;
  signalZh: string;
  adviceZh: string;
  sources: string[];
}

import { buildSecHeaders, loadSecTickerDirectory, type SecTickerRecord } from './sec-edgar-client';

export interface TickerRecord extends SecTickerRecord {}

const WINDOW_DAYS = 90;
const resultCache = new Map<string, { ts: number; value: InsiderRadarResult }>();

function round(value: number, digits = 2): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function text(value: unknown): string {
  return String(value ?? '').trim();
}

function xmlText(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!match) return '';
  return match[1]
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]*>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function number(value: string): number {
  const parsed = Number(String(value || '').replace(/[$,%\s]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
}

const TRANSACTION_NATURE_ZH: Record<string, string> = {
  P: '公开市场/私人买入',
  S: '公开市场/私人卖出',
  V: '自愿提前申报（性质见原文说明）',
  A: '发行人授予、奖励或其他取得',
  D: '向发行人处置',
  F: '支付行权价或税款（交付/代扣证券）',
  I: '依《交易法》16b-3(e)进行的酌情交易',
  M: '衍生证券行权/转换',
  C: '衍生证券转换',
  E: '空头衍生头寸到期',
  H: '长期衍生头寸到期/取消（收到对价）',
  O: '价外衍生证券行权',
  X: '价内/平价衍生证券行权',
  G: '善意赠与',
  L: '小额取得',
  W: '遗嘱/继承取得或处置',
  Z: '投票信托存入/提取',
  J: '其他交易（见 SEC 脚注）',
  K: '股权互换或类似工具',
  U: '控制权变更要约处置',
};

function transactionCodes(code: string): string[] {
  return code.split(/[\s/,]+/).map(value => value.trim()).filter(Boolean);
}

function transactionNature(code: string): string {
  const codes = transactionCodes(code);
  const primaryCode = codes.find(value => value !== 'K') || codes[0];
  if (!primaryCode) return '未识别交易性质（请核对 SEC 原文）';
  const label = TRANSACTION_NATURE_ZH[primaryCode] || `未识别代码 ${primaryCode}（请核对 SEC 原文）`;
  return codes.includes('K') && primaryCode !== 'K' ? `${label}（涉及股权互换）` : label;
}

export function buildSecArchiveCandidates(accessionNumber: string, primaryDocument?: string): string[] {
  const documentPath = text(primaryDocument);
  const basename = documentPath.split(/[\\/]/).pop() || '';
  const hasParentSegment = /(^|[\\/])\.\.([\\/]|$)/.test(documentPath);
  const safePrimary = !hasParentSegment && /^[A-Za-z0-9][A-Za-z0-9._-]*\.xml$/i.test(basename) ? basename : '';
  const safeAccession = text(accessionNumber).match(/^\d{10}-\d{2}-\d{6}$/)?.[0] || '';
  return Array.from(new Set([
    safePrimary,
    'form4.xml',
    safeAccession ? `${safeAccession}.txt` : '',
  ].filter(Boolean)));
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: buildSecHeaders(),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(15_000)]) : AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`SEC HTTP ${response.status}`);
  return response.json() as Promise<T>;
}

async function fetchText(url: string, signal?: AbortSignal): Promise<string> {
  const response = await fetch(url, {
    headers: buildSecHeaders(),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(12_000)]) : AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`SEC HTTP ${response.status}`);
  return response.text();
}

export async function loadTickerRecords(): Promise<TickerRecord[]> {
  return loadSecTickerDirectory();
}

interface SubmissionEntry {
  form: string;
  accessionNumber: string;
  filingDate: string;
  primaryDocument?: string;
}

interface SubmissionsPayload {
  cik?: string;
  name?: string;
  filings?: {
    recent?: {
      form?: string[];
      accessionNumber?: string[];
      filingDate?: string[];
      primaryDocument?: string[];
    };
  };
}

function parseTransactionTable(xml: string, tableName: 'nonDerivativeTable' | 'derivativeTable', rowName: 'nonDerivativeTransaction' | 'derivativeTransaction', filedAt: string, sourceUrl?: string): InsiderTrade[] {
  const tableMatch = xml.match(new RegExp(`<${tableName}\\b[^>]*>([\\s\\S]*?)<\\/${tableName}\\s*>`, 'i'));
  if (!tableMatch) return [];
  const securityType = tableName === 'derivativeTable' ? 'derivative' : 'stock';
  const ownerName = xmlText(xml, 'rptOwnerName');
  const officerTitle = xmlText(xml, 'officerTitle');
  const relationships = [
    /<isDirector>\s*true\s*<\/isDirector>/i.test(xml) ? '董事' : '',
    /<isOfficer>\s*true\s*<\/isOfficer>/i.test(xml) && officerTitle ? `高管·${officerTitle}` : '',
    /<is10percentOwner>\s*true\s*<\/is10percentOwner>/i.test(xml) ? '10%股东' : '',
  ].filter(Boolean);
  const role = relationships.length ? relationships.join(' · ') : '申报人';
  const plan = /<aff10b5One>\s*true\s*<\/aff10b5One>/i.test(xml) ||
    /rule 10b5-1/i.test(xml);

  const segments = tableMatch[1].split(new RegExp(`<${rowName}\\b[^>]*>`, 'i')).slice(1);
  const trades: InsiderTrade[] = [];
  for (const rawSegment of segments) {
    const segment = rawSegment.split(new RegExp(`<\\/${rowName}\\s*>`, 'i'))[0];
    const dateBlock = segment.match(/<transactionDate>([\s\S]*?)<\/transactionDate>/i)?.[1] || '';
    const codingBlock = segment.match(/<transactionCoding>([\s\S]*?)<\/transactionCoding>/i)?.[1] || '';
    const sharesBlock = segment.match(/<transactionShares>([\s\S]*?)<\/transactionShares>/i)?.[1] || '';
    const priceBlock = segment.match(/<transactionPricePerShare>([\s\S]*?)<\/transactionPricePerShare>/i)?.[1] || '';
    const shares = number(xmlText(sharesBlock, 'value'));
    const price = number(xmlText(priceBlock, 'value'));
    const code = xmlText(codingBlock, 'transactionCode').toUpperCase();
    const codes = transactionCodes(code);
    const hasPurchaseCode = codes.includes('P');
    const hasSaleCode = codes.includes('S');
    const action = hasPurchaseCode !== hasSaleCode
      ? hasPurchaseCode ? 'BUY' : 'SELL'
      : 'OTHER';

    if (!shares) continue;

    trades.push({
      filedAt,
      transactionDate: xmlText(dateBlock, 'value') || filedAt,
      ownerName: ownerName || 'Unknown',
      ownerTitleZh: role,
      action: action as InsiderTrade['action'],
      code,
      shares: round(shares, 0),
      priceUsd: securityType === 'derivative' ? 0 : round(price, 4),
      valueUsd: securityType === 'derivative' ? 0 : round(shares * price, 0),
      plan10b5: plan,
      securityType,
      transactionNatureZh: transactionNature(code),
      securityTitle: xmlText(segment, 'securityTitle') || undefined,
      ...(securityType === 'derivative' && xmlText(segment, 'underlyingSecurityTitle')
        ? { underlyingSecurityTitle: xmlText(segment, 'underlyingSecurityTitle') } : {}),
      ...(sourceUrl ? { sourceUrl } : {}),
    });
  }
  return trades;
}

export function parseForm4Transactions(xml: string, filedAt: string, sourceUrl?: string): InsiderTrade[] {
  if (typeof xml !== 'string') return [];
  return [
    ...parseTransactionTable(xml, 'nonDerivativeTable', 'nonDerivativeTransaction', filedAt, sourceUrl),
    ...parseTransactionTable(xml, 'derivativeTable', 'derivativeTransaction', filedAt, sourceUrl),
  ];
}

export function buildInsiderSummary(
  transactions: InsiderTrade[],
  scannedFilings: number
): Pick<
  InsiderRadarResult,
  'ownerCount' | 'buyCount' | 'sellCount' | 'buyValueUsd' | 'sellValueUsd' |
  'netValueUsd' | 'planSellRatio' | 'confidence' | 'signalZh' | 'adviceZh'
> {
  const commonStockTransactions = transactions.filter(trade =>
    trade.securityType !== 'derivative' && trade.action !== 'OTHER'
  );
  const owners = new Set(commonStockTransactions.map(trade => trade.ownerName));
  const buys = commonStockTransactions.filter(trade => trade.action === 'BUY');
  const sells = commonStockTransactions.filter(trade => trade.action === 'SELL');
  const buyValue = buys.reduce((sum, trade) => sum + trade.valueUsd, 0);
  const sellValue = sells.reduce((sum, trade) => sum + trade.valueUsd, 0);
  const netValue = buyValue - sellValue;
  const plannedSells = sells.filter(trade => trade.plan10b5).length;
  const planSellRatio = sells.length ? plannedSells / sells.length : 0;

  let signalZh = commonStockTransactions.length ? '内部人买卖相对平衡' : '暂无直接普通股买卖样本';
  let adviceZh = commonStockTransactions.length
    ? '没有明显一边倒的官方申报信号；仍应把技术面、基本面和财报时间放在一起判断。'
    : '授予、代扣、赠与、衍生证券等非 P/S 申报单独展示，不计入普通股买卖净额。';
  if (sellValue >= 2_000_000 && sells.length >= 3 && netValue < 0) {
    signalZh = '内部人卖出偏多';
    adviceZh = planSellRatio >= 0.6
      ? '近期卖压申报较多，但多数来自 10b5-1 预设计划，通常不宜机械看空；可收紧止损并观察是否出现额外非计划卖出。'
      : '近期卖压申报较多，且预设计划占比不高；持仓者避免重仓追高，关注是否连续出现大额非计划出售。';
  } else if (buyValue >= 250_000 && buys.length >= 2 && netValue > 0) {
    signalZh = '内部人买入偏积极';
    adviceZh = '真实自有资金买入是有价值的背景信号，但不保证股价上涨；优先等待价格结构确认，不用单一申报重仓。';
  } else if (netValue > 0) {
    signalZh = '买入略占上风';
    adviceZh = '样本偏小，只作为加分观察；重点核对买入是否为期权行权、薪酬安排或一次性事件。';
  } else if (netValue < 0) {
    signalZh = '卖出略多，但未到强警号';
    adviceZh = '高管常因税务、薪酬和分散化卖出；只有连续大额非计划卖出才更值得警惕。';
  }

  const confidence = commonStockTransactions.length === 0 ? 0 : Math.min(88, Math.round(
    32 +
    Math.min(22, owners.size * 6) +
    Math.min(20, Math.log10(Math.max(1, buyValue + sellValue)) * 5) +
    (scannedFilings >= 8 ? 8 : scannedFilings * 1)
  ));

  return {
    ownerCount: owners.size,
    buyCount: buys.length,
    sellCount: sells.length,
    buyValueUsd: round(buyValue, 0),
    sellValueUsd: round(sellValue, 0),
    netValueUsd: round(netValue, 0),
    planSellRatio: round(planSellRatio, 4),
    confidence,
    signalZh,
    adviceZh,
  };
}

export function classifyForm4Coverage(input: {
  totalFilings: number;
  scannedFilings: number;
  successfulFilings: number;
  failedFilings: number;
  transactionCount: number;
}): Pick<InsiderRadarResult, 'dataStatus' | 'reason'> {
  const total = Math.max(0, Math.floor(Number(input.totalFilings) || 0));
  const scanned = Math.min(total, Math.max(0, Math.floor(Number(input.scannedFilings) || 0)));
  const successful = Math.max(0, Math.floor(Number(input.successfulFilings) || 0));
  const failed = Math.max(0, Math.floor(Number(input.failedFilings) || 0));
  const unscanned = Math.max(0, total - scanned);
  if (total === 0) return { dataStatus: 'empty', reason: `SEC submissions 已响应；近 ${WINDOW_DAYS} 天没有 Form 4 申报` };
  if (scanned > 0 && failed >= scanned && successful === 0) {
    const omitted = unscanned ? `；另有 ${unscanned} 份本次未扫描` : '';
    return { dataStatus: 'unavailable', reason: `SEC submissions 找到 ${total} 份 Form 4；已扫描的 ${scanned} 份原文均读取失败${omitted}` };
  }
  if (failed > 0 || unscanned > 0) {
    const details = [
      failed ? `${failed}/${scanned} 份已扫描原文读取失败` : '',
      unscanned ? `另有 ${unscanned} 份超过本次扫描上限，未读取` : '',
    ].filter(Boolean).join('；');
    return { dataStatus: 'partial', reason: `SEC Form 4 覆盖不完整（${details}）；结果仅包含成功解析的申报` };
  }
  if (input.transactionCount > 0) return { dataStatus: 'live', reason: null };
  return { dataStatus: 'empty', reason: `SEC submissions 已响应；近 ${WINDOW_DAYS} 天没有可解析的内部人交易记录` };
}

export async function getInsiderRadar(symbolInput: string, signal?: AbortSignal): Promise<InsiderRadarResult> {
  const symbol = symbolInput.trim().toUpperCase().replace(/^US/, '');
  if (!symbol || /[^A-Z.-]/.test(symbol)) throw new Error('Invalid US symbol');

  const cacheKey = symbol;
  const cached = resultCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < 30 * 60_000) return cached.value;

  const records = await loadTickerRecords();
  signal?.throwIfAborted();
  const record = records.find(item => item.ticker === symbol);
  if (!record) throw new Error(`Unknown SEC ticker: ${symbol}`);

  const paddedCik = record.cik.padStart(10, '0');
  const payload = await fetchJson<SubmissionsPayload>(
    `https://data.sec.gov/submissions/CIK${paddedCik}.json`, signal
  );
  const recent = payload.filings?.recent;
  const forms = recent?.form || [];
  const accessions = recent?.accessionNumber || [];
  const filingDates = recent?.filingDate || [];
  const primaryDocuments = recent?.primaryDocument || [];
  const cutoff = Date.now() - WINDOW_DAYS * 24 * 60 * 60_000;

  const entries: SubmissionEntry[] = [];
  for (let i = 0; i < forms.length; i++) {
    const filedAt = filingDates[i] || '';
    const filedTime = new Date(filedAt).getTime();
    if (forms[i] !== '4' || !Number.isFinite(filedTime) || filedTime < cutoff) continue;
    entries.push({ form: forms[i], accessionNumber: accessions[i], filingDate: filedAt, primaryDocument: primaryDocuments[i] || undefined });
  }

  // Stay well below public-rate limits while keeping the radar responsive.
  const scannedEntries = entries.slice(0, 16);
  const chunks: SubmissionEntry[][] = [];
  for (let i = 0; i < scannedEntries.length; i += 3) chunks.push(scannedEntries.slice(i, i + 3));

  const transactions: InsiderTrade[] = [];
  let successfulFilings = 0;
  let failedFilings = 0;
  for (const chunk of chunks) {
    const results = await Promise.allSettled(chunk.map(async entry => {
      const noDash = entry.accessionNumber.replace(/-/g, '');
      let lastError: unknown = new Error('Unexpected Form 4 payload');
      for (const candidate of buildSecArchiveCandidates(entry.accessionNumber, entry.primaryDocument)) {
        try {
          const sourceUrl = `https://www.sec.gov/Archives/edgar/data/${Number(record.cik)}/${noDash}/${encodeURIComponent(candidate)}`;
          signal?.throwIfAborted();
          const xml = await fetchText(sourceUrl, signal);
          if (/<ownershipDocument/i.test(xml)) return parseForm4Transactions(xml, entry.filingDate, sourceUrl);
          lastError = new Error(`Unexpected Form 4 payload: ${candidate}`);
        } catch (error) {
          signal?.throwIfAborted();
          lastError = error;
        }
      }
      throw lastError;
    }));
    signal?.throwIfAborted();
    for (const result of results) {
      if (result.status === 'fulfilled') { successfulFilings += 1; transactions.push(...result.value); }
      else failedFilings += 1;
    }
  }

  transactions.sort((a, b) =>
    b.transactionDate.localeCompare(a.transactionDate) || a.ownerName.localeCompare(b.ownerName)
  );
  const summary = buildInsiderSummary(transactions, scannedEntries.length);
  const coverage = classifyForm4Coverage({ totalFilings: entries.length, scannedFilings: scannedEntries.length, successfulFilings, failedFilings, transactionCount: transactions.length });
  const value: InsiderRadarResult = {
    symbol,
    cik: paddedCik,
    companyName: record.title || text(payload.name),
    updatedAt: new Date().toISOString(),
    windowDays: WINDOW_DAYS,
    scannedFilings: scannedEntries.length,
    successfulFilings,
    failedFilings,
    ...coverage,
    transactions: transactions.slice(0, 12),
    derivativeTransactions: transactions.filter(trade => trade.securityType === 'derivative').length,
    ...summary,
    sources: ['SEC EDGAR Form 4', 'SEC Company Tickers'],
  };

  signal?.throwIfAborted();
  resultCache.set(cacheKey, { ts: Date.now(), value });
  if (resultCache.size > 100) {
    const oldest = [...resultCache.entries()].sort((a, b) => a[1].ts - b[1].ts)[0];
    if (oldest) resultCache.delete(oldest[0]);
  }
  return value;
}
