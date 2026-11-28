import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import type { FilingAnnotationInput, FinancialTextIndex } from '../storage/financial-text-index';

type Input = Omit<FilingAnnotationInput, 'createdAt'>;
type Proof = { expiresAt: number; previewHash: string; previewToken: string; acknowledge: boolean };
const canonical = (value: unknown) => JSON.stringify(value, (_key, row) => row && typeof row === 'object' && !Array.isArray(row)
  ? Object.fromEntries(Object.keys(row).sort().map(key => [key, row[key]])) : row);
const ttl = 5 * 60_000;

/** Read-only signed drafts, with durable idempotency delegated to the original SQLite index. */
export class FilingAnnotationConfirmation {
  constructor(private index: () => FinancialTextIndex, private key: Buffer, private now = Date.now) {
    if (!Buffer.isBuffer(key) || key.length < 32) throw new Error('批注确认签名配置无效');
  }
  private sign(input: Input, previewHash: string, expiresAt: number) {
    return createHmac('sha256', this.key).update(canonical({ schemaVersion: 1, input, previewHash, expiresAt })).digest('hex');
  }
  preview(input: Input) {
    const preview = this.index().previewAnnotation(input), expiresAt = this.now() + ttl;
    return { preview, expiresAt, previewToken: this.sign(preview.input, preview.contentHash, expiresAt) };
  }
  confirm(input: Input, proof: Proof) {
    if (proof.acknowledge !== true) throw new Error('请明确确认预览内容');
    if (!Number.isSafeInteger(proof.expiresAt) || typeof proof.previewHash !== 'string' || !/^[a-f0-9]{64}$/.test(proof.previewHash)
      || typeof proof.previewToken !== 'string' || !/^[a-f0-9]{64}$/.test(proof.previewToken)
      || !timingSafeEqual(Buffer.from(proof.previewToken, 'hex'), Buffer.from(this.sign(input, proof.previewHash, proof.expiresAt), 'hex'))) {
      throw new Error('批注预览签名无效或内容已变化');
    }
    const requestHash = createHash('sha256').update(canonical({ input, proof })).digest('hex');
    const index = this.index(), previous = index.confirmedAnnotation(input, proof.previewHash, requestHash);
    if (previous) return previous;
    if (this.now() >= proof.expiresAt || proof.expiresAt > this.now() + ttl) throw new Error('批注预览已过期，请重新预览');
    return index.confirmAnnotation(input, proof.previewHash, requestHash);
  }
}
