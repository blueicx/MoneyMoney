import { MARKET_IDS, type MarketId } from './research-contracts';

export type ResearchPrincipal =
  | { role: 'admin' }
  | { role: 'guest' }
  | { role: 'collaborator'; accountId: string; enabled: boolean };
export type ResearchAction = 'view' | 'comment' | 'edit' | 'export' | 'manage';
export type ResearchGrantLevel = 'view' | 'comment' | 'edit';
export interface ResearchSharedReference { linkId: string; contentHash: string }
interface ProjectIdentity { market: MarketId; projectId: string }
export type ResearchObject = ProjectIdentity & ({ kind: 'project' } | ({ kind: 'reference' } & ResearchSharedReference));
export interface ResearchProjectGrant extends ProjectIdentity {
  accountId: string;
  level: ResearchGrantLevel;
  revokedAt: string | null;
  references: ResearchSharedReference[];
}

const uuidSuffix = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const projectId = new RegExp('^project_' + uuidSuffix + '$');
const accountId = new RegExp('^research_account_' + uuidSuffix + '$');
const referenceId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,239}$/;
const sha256 = /^[a-f0-9]{64}$/;
const actions = ['view', 'comment', 'edit', 'export', 'manage'] as const;
const levels = ['view', 'comment', 'edit'] as const;
const validReference = (input: ResearchSharedReference) => input && typeof input.linkId === 'string' &&
  referenceId.test(input.linkId) && typeof input.contentHash === 'string' && sha256.test(input.contentHash);

/** Authorization depends on a current grant and an identity already authenticated by the caller. */
export function authorizeResearchObject(principal: ResearchPrincipal, target: ResearchObject, action: ResearchAction, grant?: ResearchProjectGrant | null): boolean {
  if (!principal || !target || !actions.includes(action) || !MARKET_IDS.includes(target.market) ||
      typeof target.projectId !== 'string' || !projectId.test(target.projectId)) return false;
  if (target.kind === 'reference') {
    if (!validReference(target) || (action !== 'view' && action !== 'export')) return false;
  } else if (target.kind !== 'project') return false;
  if (principal.role === 'admin') return true;
  if (principal.role !== 'collaborator' || principal.enabled !== true || typeof principal.accountId !== 'string' ||
      !accountId.test(principal.accountId) || action === 'manage') return false;
  if (!grant || grant.revokedAt !== null || grant.accountId !== principal.accountId || grant.projectId !== target.projectId ||
      grant.market !== target.market || !levels.includes(grant.level) || !Array.isArray(grant.references) || grant.references.length > 200) return false;
  if (target.kind === 'reference') {
    return grant.references.some(ref => validReference(ref) && ref.linkId === target.linkId && ref.contentHash === target.contentHash);
  }
  if (action === 'edit') return grant.level === 'edit';
  if (action === 'comment') return grant.level === 'edit' || grant.level === 'comment';
  return action === 'view' || action === 'export';
}
