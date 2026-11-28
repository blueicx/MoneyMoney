import { createHash, createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { FinancialTextIndex, FilingTextInput } from '../storage/financial-text-index';

type Proof = { draftId: string; expiresAt: number; previewHash: string; previewToken: string; acknowledge: boolean; expectedRevision: number };
const ttl = 5 * 60_000;
const canonical = (value: unknown) => JSON.stringify(value, (_key, row) => row && typeof row === 'object' && !Array.isArray(row)
  ? Object.fromEntries(Object.keys(row).sort().map(key => [key, row[key]])) : row);

/** Unconfirmed downloads stay bounded in memory. Durable receipts live in the index transaction. */
export class FilingIndexConfirmation {
  private drafts = new Map<string, { input: FilingTextInput; expiresAt: number }>();
  constructor(private index: () => FinancialTextIndex, private key: Buffer, private now = Date.now) {
    if (!Buffer.isBuffer(key) || key.length < 32) throw new Error('原文确认签名配置无效');
  }
  private identity(actor: string, requestId: string) {
    if (typeof actor !== 'string' || !actor.trim() || actor.length > 200 || /[\x00-\x1f\x7f]/.test(actor)
      || typeof requestId !== 'string' || !/^[A-Za-z0-9._:-]{8,128}$/.test(requestId)) throw new Error('原文确认作者或请求身份无效');
  }
  private sign(proof: Pick<Proof, 'draftId' | 'expiresAt' | 'previewHash' | 'expectedRevision'>, actor: string, requestId: string) {
    return createHmac('sha256', this.key).update(canonical({ schemaVersion: 1, ...proof, actor, requestId })).digest('hex');
  }
  preview(input: FilingTextInput, actor: string, requestId: string) {
    this.identity(actor, requestId);
    const frozen = structuredClone(input), preview = this.index().previewIndex(frozen), expiresAt = this.now() + ttl, draftId = randomUUID();
    for (const [id, draft] of this.drafts) if (draft.expiresAt <= this.now()) this.drafts.delete(id);
    while (this.drafts.size >= 4) this.drafts.delete(this.drafts.keys().next().value!);
    this.drafts.set(draftId, { input: frozen, expiresAt });
    return { preview, revision: preview.revision, draftId, expiresAt,
      previewToken: this.sign({ draftId, expiresAt, previewHash: preview.contentHash, expectedRevision: preview.revision }, actor, requestId) };
  }
  confirm(proof: Proof, actor: string, requestId: string) {
    this.identity(actor, requestId);
    if (!proof || proof.acknowledge !== true) throw new Error('请明确确认原文预览');
    if (Object.keys(proof).some(key => !['draftId','expiresAt','previewHash','previewToken','acknowledge','expectedRevision'].includes(key))
      || typeof proof.draftId !== 'string' || !/^[a-f0-9-]{36}$/.test(proof.draftId) || !Number.isSafeInteger(proof.expiresAt)
      || !Number.isSafeInteger(proof.expectedRevision) || proof.expectedRevision < 0
      || typeof proof.previewHash !== 'string' || !/^[a-f0-9]{64}$/.test(proof.previewHash)
      || typeof proof.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(proof.previewToken)
      || !timingSafeEqual(Buffer.from(proof.previewToken, 'hex'), Buffer.from(this.sign({ draftId: proof.draftId, expiresAt: proof.expiresAt, previewHash: proof.previewHash, expectedRevision: proof.expectedRevision }, actor, requestId), 'hex'))) throw new Error('原文预览签名无效');
    const requestHash = createHash('sha256').update(canonical({ proof, actor, requestId })).digest('hex');
    const previous = this.index().confirmedIndex(requestId, requestHash, actor);
    if (previous) return previous;
    if (this.now() >= proof.expiresAt || proof.expiresAt > this.now() + ttl) throw new Error('原文预览已过期，请重新预览');
    const draft = this.drafts.get(proof.draftId);
    if (!draft || draft.expiresAt !== proof.expiresAt) throw new Error('未确认草稿已失效或服务已重启，请重新预览');
    const record = this.index().confirmIndex(draft.input, proof.previewHash, proof.expectedRevision, requestId, requestHash, actor);
    this.drafts.delete(proof.draftId);
    return record;
  }
}
