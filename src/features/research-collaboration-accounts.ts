import { createHash, createHmac, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { SQLiteStateStore } from '../storage/sqlite-state';

type State = Pick<SQLiteStateStore, 'get' | 'set' | 'transaction' | 'appendAudit' | 'health' | 'getIdempotent' | 'setIdempotent'>;
type Credential = { scheme: 'scrypt-v1'; salt: string; digest: string };
interface Account { id: string; username: string; enabled: boolean; epoch: number; createdAt: string; credential: Credential }
interface Accounts { schemaVersion: 1; revision: number; rows: Account[] }
interface Session { digest: string; accountId: string; epoch: number; expiresAt: number }
interface SessionDoc { schemaVersion: 1; rows: Session[] }

const accountsKey = 'research-collaboration-accounts:v1';
const sessionsKey = 'research-collaboration-sessions:v1';
const usernamePattern = /^[a-z0-9][a-z0-9._-]{2,39}$/;
const saltPattern = /^[a-f0-9]{32}$/;
const digestPattern = /^[a-f0-9]{64}$/;
const idPattern = /^research_account_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const limit = 100, sessionCap = 500, sessionTtl = 12 * 3600000, windowMs = 60000;
const hashValue = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const seal = <T extends object>(value: T) => ({ ...value, contentHash: hashValue(value) });
const usernameFor = (value: unknown) => typeof value === 'string' ? value.trim().toLowerCase() : '';
const publicAccount = ({ id, username, enabled, createdAt }: Account) => ({ id, username, enabled, createdAt });
const passwordSize = (value: unknown): value is string => typeof value === 'string' && Buffer.byteLength(value, 'utf8') >= 12 && Buffer.byteLength(value, 'utf8') <= 256;
const sameBytes = (left: string, right: string) => {
  const a = Buffer.from(left, 'hex'), b = Buffer.from(right, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
};
const credentialHash = (password: string, salt: string) => new Promise<string>((resolve, reject) =>
  scrypt(password, Buffer.from(salt, 'hex'), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 },
    (error, bytes) => error ? reject(error) : resolve(bytes.toString('hex'))));

/** Independent credentials: no project, administrator JWT or trading permission is carried by the session token. */
export class ResearchCollaboratorAccounts {
  private dummy = { salt: randomBytes(16).toString('hex'), digest: randomBytes(32).toString('hex') };
  private csrfKey = randomBytes(32);
  private inFlight = 0;
  private attempts = new Map<string, { count: number; until: number }>();
  private sweptAt = 0;
  constructor(private state: State, private now = Date.now) {}

  private read<T extends object>(key: string, fallback: T): T {
    const raw = this.state.get<T & { contentHash: string }>(key);
    if (!this.state.health.ok) throw Error('协作账号状态不可用');
    if (!raw) return fallback;
    const { contentHash, ...body } = raw;
    if (!digestPattern.test(contentHash) || hashValue(body) !== contentHash) throw Error('协作账号状态不可核验');
    return body as T;
  }
  private accounts() {
    const doc = this.read<Accounts>(accountsKey, { schemaVersion: 1, revision: 0, rows: [] });
    if (doc.schemaVersion !== 1 || !Number.isSafeInteger(doc.revision) || doc.revision < 0 || !Array.isArray(doc.rows) || doc.rows.length > limit ||
        doc.rows.some(row => !row || !idPattern.test(row.id) || !usernamePattern.test(row.username) || typeof row.enabled !== 'boolean' ||
          !Number.isSafeInteger(row.epoch) || row.epoch < 1 || !Number.isFinite(Date.parse(row.createdAt)) || row.credential?.scheme !== 'scrypt-v1' ||
          !saltPattern.test(row.credential.salt) || !digestPattern.test(row.credential.digest)) ||
        new Set(doc.rows.map(row => row.username)).size !== doc.rows.length || new Set(doc.rows.map(row => row.id)).size !== doc.rows.length) {
      throw Error('协作账号目录不可核验');
    }
    return doc;
  }
  private sessions() {
    const doc = this.read<SessionDoc>(sessionsKey, { schemaVersion: 1, rows: [] });
    if (doc.schemaVersion !== 1 || !Array.isArray(doc.rows) || doc.rows.length > sessionCap || doc.rows.some(row => !row ||
      !digestPattern.test(row.digest) || !idPattern.test(row.accountId) || !Number.isSafeInteger(row.epoch) || row.epoch < 1 || !Number.isSafeInteger(row.expiresAt)) ||
      new Set(doc.rows.map(row => row.digest)).size !== doc.rows.length) throw Error('协作会话目录不可核验');
    return doc;
  }
  private audit(action: string, info: Record<string, string | number | boolean>) {
    this.state.appendAudit({ id: 'research-collaboration:' + randomUUID(), action, detail: JSON.stringify(info), at: new Date(this.now()).toISOString() });
  }
  list() {
    const doc = this.accounts();
    return { revision: doc.revision, accounts: doc.rows.map(publicAccount) };
  }
  exists(id: string) { return this.accounts().rows.some(row => row.id === id); }
  private accountChange(input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('账号操作无效');
    const row = input as Record<string, unknown>;
    if (row.kind === 'create' && Object.keys(row).every(k=>k==='kind'||k==='username') && usernamePattern.test(usernameFor(row.username))) {
      return {kind:'create' as const,username:usernameFor(row.username)};
    }
    if (row.kind === 'state' && Object.keys(row).every(k=>['kind','id','enabled'].includes(k)) &&
      typeof row.id === 'string' && idPattern.test(row.id) && typeof row.enabled === 'boolean') return {kind:'state' as const,id:row.id,enabled:row.enabled};
    throw Error('账号操作无效');
  }
  private sign(actor: string, command: unknown, revision: number, expiresAt: number) {
    return createHmac('sha256',this.csrfKey).update(JSON.stringify({actor,command,revision,expiresAt})).digest('hex');
  }
  previewChange(input: unknown, actor: string) {
    const command=this.accountChange(input), doc=this.accounts();
    if (!actor) throw Error('管理员身份无效');
    if (command.kind==='create' && (doc.rows.some(row=>row.username===command.username)||doc.rows.length>=limit)) throw Error('协作账号已存在或目录已满');
    const account=command.kind==='state' ? doc.rows.find(row=>row.id===command.id) : null;
    if (command.kind==='state' && (!account || account.enabled===command.enabled)) throw Error('账号不存在或状态已相同');
    const expiresAt=this.now()+5*60_000;
    return {expectedRevision:doc.revision,expiresAt,previewToken:this.sign(actor,command,doc.revision,expiresAt),
      summary:{...command,username:account?.username ?? (command.kind==='create' ? command.username : null)}};
  }
  async confirmChange(input: unknown, password: unknown, actor: string, proof: {
    expectedRevision: number; expiresAt: number; previewToken: string; acknowledge: boolean; requestId: string;
  }) {
    const command=this.accountChange(input);
    if (!actor || proof?.acknowledge!==true || !Number.isSafeInteger(proof.expectedRevision) || !Number.isSafeInteger(proof.expiresAt) ||
      typeof proof.previewToken!=='string' || !digestPattern.test(proof.previewToken) || typeof proof.requestId!=='string' ||
      !/^[A-Za-z0-9._:-]{16,120}$/.test(proof.requestId) ||
      (command.kind==='create' ? !passwordSize(password) : password!==undefined)) throw Error('缺少有效确认、版本或口令');
    const key='research-collab-account:'+hashValue([actor,proof.requestId]);
    const fingerprint=hashValue([command,proof.expectedRevision,proof.expiresAt,proof.previewToken]);
    type Completed = {fingerprint:string; result:ReturnType<typeof publicAccount>};
    const checkPrior=()=>{
      const stored=this.state.getIdempotent<Completed>(key);
      if (stored && stored.fingerprint!==fingerprint) throw Error('幂等键已用于其他请求');
      return stored?.result;
    };
    const verify=()=>{
      if (this.now()>=proof.expiresAt || !sameBytes(proof.previewToken,this.sign(actor,command,proof.expectedRevision,proof.expiresAt))) throw Error('账号预览已失效，请重新预览');
    };
    const save=(result:ReturnType<typeof publicAccount>)=>{
      verify();
      this.state.setIdempotent(key,{fingerprint,result});
    };
    const prior=checkPrior();
    // A retry cannot set a different password. No plaintext or password verifier is stored in the retry record.
    if(prior)return prior;
    verify();
    try {
      if(command.kind==='create')return await this.create(command.username,password as string,proof.expectedRevision,actor,save);
      return this.state.transaction(()=>{
        const result=this.setEnabled(command.id,command.enabled,proof.expectedRevision,actor);
        save(result);
        return result;
      });
    }catch(error){const complete=checkPrior();if(complete)return complete;throw error;}
  }
  async create(usernameValue: string, password: string, expectedRevision: number, actor: string, afterWrite?: (result:ReturnType<typeof publicAccount>)=>void) {
    const username = usernameFor(usernameValue);
    if (!usernamePattern.test(username) || !passwordSize(password) || !actor) throw Error('协作账号名称、口令长度或管理员身份无效');
    const initial = this.accounts();
    if (initial.revision !== expectedRevision) throw Error('协作账号版本已变化');
    if (initial.rows.some(row => row.username === username) || initial.rows.length >= limit) throw Error('协作账号已存在或目录已满');
    const salt = randomBytes(16).toString('hex'), digest = await this.derive(password, salt);
    return this.state.transaction(() => {
      const doc = this.accounts();
      if (doc.revision !== expectedRevision) throw Error('协作账号版本已变化');
      if (doc.rows.some(row => row.username === username) || doc.rows.length >= limit) throw Error('协作账号已存在或目录已满');
      const account: Account = { id: 'research_account_' + randomUUID(), username, enabled: true, epoch: 1,
        createdAt: new Date(this.now()).toISOString(), credential: { scheme: 'scrypt-v1', salt, digest } };
      this.state.set(accountsKey, seal({ ...doc, revision: doc.revision + 1, rows: [...doc.rows, account] }), 1);
      this.audit('research-collaboration-account-create', { actor, accountId: account.id, revision: doc.revision + 1 });
      const result=publicAccount(account);
      afterWrite?.(result);
      return result;
    });
  }
  setEnabled(id: string, enabled: boolean, expectedRevision: number, actor: string) {
    if (!idPattern.test(id) || typeof enabled !== 'boolean' || !actor) throw Error('协作账号状态请求无效');
    return this.state.transaction(() => {
      const doc = this.accounts(), index = doc.rows.findIndex(row => row.id === id);
      if (doc.revision !== expectedRevision) throw Error('协作账号版本已变化');
      if (index < 0) throw Error('协作账号不存在');
      const prior = doc.rows[index];
      if (prior.enabled === enabled) return publicAccount(prior);
      const current = { ...prior, enabled, epoch: prior.epoch + 1 };
      doc.rows[index] = current;
      this.state.set(accountsKey, seal({ ...doc, revision: doc.revision + 1 }), 1);
      const sessions = this.sessions();
      this.state.set(sessionsKey, seal({ ...sessions, rows: sessions.rows.filter(row => row.accountId !== id) }), 1);
      this.audit('research-collaboration-account-state', { actor, accountId: id, enabled, revision: doc.revision + 1 });
      return publicAccount(current);
    });
  }
  private limitAttempt(username: string, client: string) {
    const now = this.now();
    if (now - this.sweptAt >= windowMs || now < this.sweptAt) {
      for (const [key, entry] of this.attempts) if (entry.until <= now || now < this.sweptAt) this.attempts.delete(key);
      this.sweptAt = now;
    }
    const keys = ['account:', 'client:'].map((prefix, index) => prefix + hashValue(index ? String(client).slice(0, 200) : username));
    const current = keys.map(key => this.attempts.get(key)).map(row => row && row.until > now ? row : { count: 0, until: now + windowMs });
    if (current.some(row => row.count >= 5) || (this.attempts.size + keys.filter(key => !this.attempts.has(key)).length > 10000)) throw Error('协作登录过于频繁');
    keys.forEach((key, index) => this.attempts.set(key, { ...current[index], count: current[index].count + 1 }));
  }
  private async derive(password: string, salt: string) {
    if (this.inFlight >= 2) throw Error('协作口令验证过于频繁');
    this.inFlight++;
    try { return await credentialHash(password, salt); } finally { this.inFlight--; }
  }
  async login(usernameValue: string, password: string, client: string, replacedToken = '') {
    const username = usernameFor(usernameValue);
    this.limitAttempt(usernamePattern.test(username) ? username : '', client);
    const account = usernamePattern.test(username) ? this.accounts().rows.find(row => row.username === username && row.enabled) : null;
    const credential = account?.credential ?? this.dummy;
    const digest = await this.derive(passwordSize(password) ? password : 'invalid-credential-placeholder', credential.salt);
    if (!account || !passwordSize(password) || !sameBytes(digest, credential.digest)) throw Error('账号或口令无效');
    return this.state.transaction(() => {
      const current = this.accounts().rows.find(row => row.id === account.id && row.enabled && row.epoch === account.epoch && row.credential.digest === credential.digest);
      if (!current) throw Error('账号或口令无效');
      const now = this.now(), sessions = this.sessions(), token = randomBytes(32).toString('hex'), expiresAt = now + sessionTtl;
      const replacedHash=digestPattern.test(replacedToken)?hashValue(replacedToken):null;
      const replaced=sessions.rows.find(row=>row.digest===replacedHash);
      const rows = sessions.rows.filter(row => row.expiresAt > now && row.digest!==replacedHash);
      if (rows.length >= sessionCap) throw Error('协作会话容量已满，请注销旧会话');
      this.state.set(sessionsKey, seal({ ...sessions, rows: [...rows, { digest: hashValue(token), accountId: current.id, epoch: current.epoch, expiresAt }] }), 1);
      if(replaced)this.audit('research-collaboration-logout',{accountId:replaced.accountId});
      this.audit('research-collaboration-login', { accountId: current.id, expiresAt });
      return { token, expiresAt, account: publicAccount(current) };
    });
  }
  authenticate(token: string) {
    if (typeof token !== 'string' || !digestPattern.test(token)) return null;
    const session = this.sessions().rows.find(row => row.digest === hashValue(token) && row.expiresAt > this.now());
    if (!session) return null;
    const row = this.accounts().rows.find(row => row.id === session.accountId && row.enabled && row.epoch === session.epoch);
    return row ? { role: 'collaborator' as const, accountId: row.id, enabled: true, username: row.username, expiresAt: session.expiresAt } : null;
  }
  csrfFor(token: string) {
    if (!this.authenticate(token)) throw Error('协作会话不存在');
    return createHmac('sha256', this.csrfKey).update(token).digest('hex');
  }
  checkCsrf(token: string, csrf: string) {
    if (typeof csrf !== 'string' || !digestPattern.test(csrf)) return false;
    try { return sameBytes(csrf, this.csrfFor(token)); } catch { return false; }
  }
  withSession<T>(work:()=>T):T { return this.state.transaction(work); }
  revoke(token: string) {
    if (typeof token !== 'string' || !digestPattern.test(token)) return false;
    return this.state.transaction(() => {
      const doc = this.sessions(), tokenHash = hashValue(token), current = doc.rows.find(row => row.digest === tokenHash);
      if (!current) return false;
      this.state.set(sessionsKey, seal({ ...doc, rows: doc.rows.filter(row => row.digest !== tokenHash) }), 1);
      this.audit('research-collaboration-logout', { accountId: current.accountId });
      return true;
    });
  }
}
