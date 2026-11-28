import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { SQLiteStateStore } from '../storage/sqlite-state';

/**
 * Local-only scheduled reports. A schedule pins a project and the explicit
 * 2–6 references required by the existing report builder, generates HTML and
 * JSON into the local reports directory and never sends a notification.
 */

type Store = Pick<SQLiteStateStore, 'get' | 'set' | 'transaction' | 'appendAudit' | 'getAudit' | 'health' | 'acquireLease' | 'refreshLease' | 'releaseLease'>;

export type ReportCadence = 'daily' | 'weekly';

export interface ReportSchedule {
  id: string;
  projectId: string;
  linkIds: string[];
  cadence: ReportCadence;
  timeOfDay: string;
  timezone: 'Asia/Shanghai';
  enabled: boolean;
  version: number;
  createdAt: string;
  updatedAt: string;
  lastRunWindow: string | null;
  lastGeneratedAt: string | null;
  lastFailureWindow: string | null;
  failureCount: number;
  deleted: boolean;
  contentHash: string;
}

export interface ReportGeneration {
  html: string;
  json: string;
}

const INDEX_KEY = 'report-schedule:index:v1';
const RUN_LEASE_KEY = 'report-schedule:publish:v1';
const RUN_LEASE_MS = 120_000;
const MAX_REPORT_BYTES = 16 * 1024 * 1024;
const windowFormat=/^\d{4}-\d{2}-\d{2}:(daily|weekly)$/;
const digestFormat=/^[a-f0-9]{64}$/;
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const bytesHash = (value: Buffer|string) => createHash('sha256').update(value).digest('hex');
const projectPattern = /^project_[a-f0-9-]{36}$/;
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/;

function assertHealth(state: Store): void {
  if (!state.health.ok) throw new Error('报告计划存储不可用');
}

function shanghaiClock(now: number): { date: string; weekday: number; minutes: number } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short' }).formatToParts(new Date(now));
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? '';
  const weekdayMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return { date: `${get('year')}-${get('month')}-${get('day')}`, weekday: weekdayMap[get('weekday')] ?? 0, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}

function windowKey(schedule: ReportSchedule, now: number): string {
  const clock = shanghaiClock(now);
  const weeklyStart = new Date(Date.parse(`${clock.date}T00:00:00+08:00`) - ((clock.weekday + 6) % 7) * 86_400_000);
  const week = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(weeklyStart);
  return schedule.cadence === 'weekly' ? `${week}:weekly` : `${clock.date}:daily`;
}

function isDue(schedule: ReportSchedule, now: number): boolean {
  if (!schedule.enabled || schedule.deleted) return false;
  const clock = shanghaiClock(now);
  const [hour, minute] = schedule.timeOfDay.split(':').map(Number);
  if (clock.minutes < hour * 60 + minute) return false;
  if (schedule.cadence === 'weekly' && clock.weekday !== 1) return false;
  return schedule.lastRunWindow !== windowKey(schedule, now);
}

export class ReportScheduleStore {
  constructor(private state: Store, private root: string, private generate: (projectId: string, linkIds: string[]) => ReportGeneration, private now = Date.now) {}

  private index(): string[] {
    assertHealth(this.state);
    const value = this.state.get<string[]>(INDEX_KEY) || [];
    if (!Array.isArray(value) || value.some(id => !/^report_schedule_[a-f0-9-]{36}$/.test(id))) throw new Error('报告计划目录不可核验');
    return [...value];
  }

  private read(id: string): ReportSchedule {
    if (!/^report_schedule_[a-f0-9-]{36}$/.test(id)) throw new Error('报告计划身份无效');
    const row = this.state.get<ReportSchedule>('report-schedule:record:' + id);
    if (!row || row.id !== id) throw new Error('报告计划不存在或损坏');
    const { contentHash, ...payload } = row;
    if (contentHash !== digest(payload)) throw new Error('报告计划内容Hash不一致');
    return structuredClone(row);
  }

  private write(record: ReportSchedule): ReportSchedule {
    this.state.set('report-schedule:record:' + record.id, record, 1);
    return structuredClone(record);
  }

  private validateProject(projectId: string): void {
    if (typeof projectId !== 'string' || !projectPattern.test(projectId)) throw new Error('报告计划项目身份无效');
  }

  private validateLinks(linkIds: unknown): string[] {
    if (!Array.isArray(linkIds) || linkIds.length < 2 || linkIds.length > 6 || linkIds.some(id => typeof id !== 'string' || !id.trim() || id.length > 240) || new Set(linkIds).size !== linkIds.length) throw new Error('报告计划必须明确选择 2–6 项互不重复的引用');
    return linkIds.map(id => String(id).trim());
  }

  list() {
    return this.index().map(id => this.read(id)).filter(row => !row.deleted).sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  get(id: string) {
    return this.read(id);
  }

  create(input: { projectId: string; linkIds: string[]; cadence: ReportCadence; timeOfDay: string; requestId: string }) {
    this.validateProject(input?.projectId);
    const linkIds = this.validateLinks(input.linkIds);
    if (!['daily', 'weekly'].includes(String(input.cadence))) throw new Error('报告频率无效');
    if (typeof input.timeOfDay !== 'string' || !timePattern.test(input.timeOfDay)) throw new Error('报告时间必须是 HH:MM');
    if (typeof input.requestId !== 'string' || !/^[\w-]{16,128}$/.test(input.requestId)) throw new Error('报告计划请求ID无效');
    const requestHash = digest({ projectId: input.projectId, linkIds, cadence: input.cadence, timeOfDay: input.timeOfDay });
    return this.state.transaction(() => {
      const requests = this.state.get<Record<string, { requestHash: string; id: string }>>('report-schedule:requests:v1') || {};
      const prior = requests[input.requestId];
      if (prior) {
        if (prior.requestHash !== requestHash) throw Error('请求ID已绑定其他报告计划');
        return this.read(prior.id);
      }
      const ids = this.index();
      if (ids.length >= 200) throw Error('报告计划已达上限，未删除旧记录');
      const at = new Date(this.now()).toISOString();
      const payload = {
        id: 'report_schedule_' + randomUUID(),
        projectId: input.projectId,
        linkIds,
        cadence: input.cadence,
        timeOfDay: input.timeOfDay,
        timezone: 'Asia/Shanghai' as const,
        enabled: true,
        version: 1,
        createdAt: at,
        updatedAt: at,
        lastRunWindow: null,
        lastGeneratedAt: null,
        lastFailureWindow: null,
        failureCount: 0,
        deleted: false,
      };
      const record: ReportSchedule = { ...payload, contentHash: digest(payload) };
      this.write(record);
      this.state.set(INDEX_KEY, [...ids, record.id], 1);
      this.state.set('report-schedule:requests:v1', { ...requests, [input.requestId]: { requestHash, id: record.id } }, 1);
      this.state.appendAudit({ id: randomUUID(), at, action: 'report-schedule-created', detail: JSON.stringify({ id: record.id, projectId: record.projectId, timezone: record.timezone }) });
      return record;
    });
  }

  update(id: string, expectedVersion: number, patch: { enabled?: boolean; linkIds?: string[]; cadence?: ReportCadence; timeOfDay?: string }) {
    return this.state.transaction(() => {
      const current = this.read(id);
      if (current.deleted) throw Error('报告计划已删除');
      if (current.version !== expectedVersion) throw Error('报告计划版本已变化，请刷新重试');
      const next = { ...current };
      if (patch.enabled !== undefined) {
        if (typeof patch.enabled !== 'boolean') throw Error('启用状态无效');
        next.enabled = patch.enabled;
      }
      if (patch.linkIds !== undefined) next.linkIds = this.validateLinks(patch.linkIds);
      if (patch.cadence !== undefined) {
        if (!['daily', 'weekly'].includes(String(patch.cadence))) throw Error('报告频率无效');
        next.cadence = patch.cadence;
      }
      if (patch.timeOfDay !== undefined) {
        if (!timePattern.test(String(patch.timeOfDay))) throw Error('报告时间必须是 HH:MM');
        next.timeOfDay = patch.timeOfDay;
      }
      next.version = current.version + 1;
      next.updatedAt = new Date(this.now()).toISOString();
      const { contentHash: _ignored, ...payload } = next;
      void _ignored;
      const record: ReportSchedule = { ...next, contentHash: digest(payload) };
      this.write(record);
      this.state.appendAudit({ id: randomUUID(), at: record.updatedAt, action: 'report-schedule-updated', detail: JSON.stringify({ id, version: record.version }) });
      return record;
    });
  }

  remove(id: string, expectedVersion: number) {
    return this.state.transaction(() => {
      const current = this.read(id);
      if (current.version !== expectedVersion) throw Error('报告计划版本已变化，请刷新重试');
      const next = { ...current, deleted: true, enabled: false, version: current.version + 1, updatedAt: new Date(this.now()).toISOString() };
      const { contentHash: _ignored, ...payload } = next;
      void _ignored;
      const record: ReportSchedule = { ...next, contentHash: digest(payload) };
      this.write(record);
      this.state.appendAudit({ id: randomUUID(), at: record.updatedAt, action: 'report-schedule-deleted', detail: JSON.stringify({ id }) });
      return record;
    });
  }

  preview(id: string, now = this.now()) {
    const record = this.read(id);
    return { id, due: isDue(record, now), window: windowKey(record, now), timezone: record.timezone, wouldWrite: isDue(record, now) };
  }

  private outputDirectory(folder: string, id: string, create: boolean): boolean {
    if (!fs.existsSync(folder)) {
      if (!create) return false;
      fs.mkdirSync(folder, { recursive: true });
    }
    if (!fs.lstatSync(folder).isDirectory() || fs.realpathSync(folder) !== path.join(fs.realpathSync(this.root), id)) {
      throw Error('报告目录无法核验');
    }
    return true;
  }

  private readArtifact(file: string, limit: number): Buffer {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size < 1 || stat.size > limit) throw Error('报告文件无法核验');
    const bytes = fs.readFileSync(file);
    if (bytes.length !== stat.size) throw Error('核验期间报告文件已变化');
    return bytes;
  }

  private verifyPublication(pointer: ReportSchedule, window: string, target: string, now: number, historical=false,byteLimit=MAX_REPORT_BYTES) {
    const directory = target + '.report', legacy = target + '.manifest.json';
    const bundled = fs.existsSync(directory), flat = fs.existsSync(legacy);
    if (!bundled && !flat) return null;
    try {
      if ((bundled && flat) || (bundled && !fs.lstatSync(directory).isDirectory())) throw Error('报告发布位置冲突');
      const manifestPath = bundled ? path.join(directory, 'manifest.json') : legacy;
      const raw = JSON.parse(this.readArtifact(manifestPath, 32 * 1024).toString('utf8'));
      const runId = digest([pointer.id, window]), generatedAt = Date.parse(raw.generatedAt);
      if (raw.scheduleId !== pointer.id || raw.projectId !== pointer.projectId || raw.window !== window ||
          !Array.isArray(raw.linkIds) || raw.linkIds.length<2 || raw.linkIds.length>6 ||
          (!historical&&JSON.stringify(raw.linkIds) !== JSON.stringify(pointer.linkIds)) ||
          !Number.isFinite(generatedAt) || generatedAt < Date.parse(pointer.createdAt) || generatedAt > now ||
          (bundled && (raw.schema !== 2 || raw.runId !== runId ||
            (historical?(!Number.isSafeInteger(raw.scheduleVersion)||raw.scheduleVersion<1||raw.scheduleVersion>pointer.version):raw.scheduleVersion !== pointer.version)))) throw Error('报告发布身份不一致');
      const html = this.readArtifact(bundled ? path.join(directory, 'report.html') : target + '.html', byteLimit);
      const json = this.readArtifact(bundled ? path.join(directory, 'report.json') : target + '.json', byteLimit);
      if (bytesHash(html) !== raw.htmlHash || bytesHash(json) !== raw.jsonHash) throw Error('报告文件 Hash 不一致');
      return { proof:{ runId, generatedAt: new Date(generatedAt).toISOString(), htmlHash: raw.htmlHash as string, jsonHash: raw.jsonHash as string },html,json };
    } catch {
      throw Error('已存在报告的清单与文件无法核验，保留原文件');
    }
  }

  private archivedProof(pointer:ReportSchedule,window:string){
    if(!windowFormat.test(window))throw Error('报告时段无效');
    const yearDay=window.slice(0,10),epoch=Date.parse(yearDay+'T00:00:00Z');
    if(!Number.isFinite(epoch)||new Date(epoch).toISOString().slice(0,10)!==yearDay)throw Error('报告时段无效');
    const runId=digest([pointer.id,window]),row=this.state.getAudit('report-run:'+runId);
    if(!row||!['report-schedule-reconciled','report-schedule-generated'].includes(row.action))return null;
    try{
      const value=JSON.parse(row.detail);
      if(value.id!==pointer.id||value.projectId!==pointer.projectId||value.window!==window||value.runId!==runId||
        typeof value.generatedAt!=='string'||value.generatedAt!==row.at||!Number.isFinite(Date.parse(value.generatedAt))||
        typeof value.htmlHash!=='string'||typeof value.jsonHash!=='string'||!digestFormat.test(value.htmlHash)||!digestFormat.test(value.jsonHash))throw Error('审计证据不一致');
      return {window,runId,generatedAt:value.generatedAt as string,htmlHash:value.htmlHash as string,jsonHash:value.jsonHash as string};
    }catch{throw Error('报告审计证据无法核验');}
  }

  latestArchivedProof(id:string){
    const pointer=this.read(id);
    if(!pointer.lastRunWindow)return null;
    const proof=this.archivedProof(pointer,pointer.lastRunWindow);
    return proof&&proof.generatedAt===pointer.lastGeneratedAt?proof:null;
  }

  archivedReport(id:string,window:string,runId:string,format:'html'|'json',byteLimit=MAX_REPORT_BYTES){
    const pointer=this.read(id),audit=this.archivedProof(pointer,window);
    if(!audit||audit.runId!==runId)throw Error('报告或原始审计证据不存在');
    const folder=path.resolve(this.root,pointer.id),target=path.resolve(folder,window.replace(':','_'));
    const verified=this.outputDirectory(folder,pointer.id,false)?this.verifyPublication(pointer,window,target,this.now(),true,Math.min(byteLimit,MAX_REPORT_BYTES)):null;
    if(!verified||verified.proof.generatedAt!==audit.generatedAt||verified.proof.htmlHash!==audit.htmlHash||verified.proof.jsonHash!==audit.jsonHash){
      throw Error('已保存报告与原始审计不一致，保留原件');
    }
    return {window,runId,bytes:verified[format],hash:format==='html'?audit.htmlHash:audit.jsonHash};
  }

  runDue(now = this.now()): { generated: string[]; skipped: string[]; failed: Array<{ id: string; reason: string }> } {
    const generated: string[] = [], skipped: string[] = [], failed: Array<{ id: string; reason: string }> = [];
    const owner = randomUUID(), lease = () => this.state.refreshLease(RUN_LEASE_KEY, owner, this.now(), RUN_LEASE_MS);
    if (!this.state.acquireLease(RUN_LEASE_KEY, owner, this.now(), RUN_LEASE_MS)) return { generated, skipped, failed };
    try {
      for (const pointer of this.list()) {
        if (!isDue(pointer, now)) continue;
        if (!lease()) break;
        const window = windowKey(pointer, now);
        if (pointer.lastFailureWindow === window && pointer.failureCount >= 3) { skipped.push(pointer.id); continue; }
        const folder = path.resolve(this.root, pointer.id), target = path.resolve(folder, window.replace(':', '_'));
        const currentPointer = () => {
          const row = this.read(pointer.id);
          return row.contentHash === pointer.contentHash && isDue(row, now) ? row : null;
        };
        try {
          let manifest = this.outputDirectory(folder, pointer.id, false) ? this.verifyPublication(pointer, window, target, now)?.proof??null : null;
          const recovered = !!manifest;
          const output = recovered ? null : this.generate(pointer.projectId, [...pointer.linkIds]);
          if (output && (typeof output.html !== 'string' || typeof output.json !== 'string' || !output.html || !output.json ||
            Buffer.byteLength(output.html) > MAX_REPORT_BYTES || Buffer.byteLength(output.json) > MAX_REPORT_BYTES)) throw Error('报告生成器返回空内容或超过文件上限');
          if (!manifest && !output) throw Error('报告生成器没有返回内容');
          const committed = this.state.transaction(() => {
            // Refresh also takes the SQLite write lock for the publish decision.
            if (!lease()) return false;
            const current = currentPointer();
            if (!current) return false;
            if (!manifest) {
              if (!output) throw Error('报告生成结果缺失');
              this.outputDirectory(folder, pointer.id, true);
              const destination = target + '.report';
              if (fs.existsSync(destination) || fs.existsSync(target + '.manifest.json') || fs.existsSync(target + '.html') || fs.existsSync(target + '.json')) {
                throw Error('报告发布位置已有保存内容，保留原文件');
              }
              const prepared = { schema: 2, runId: digest([pointer.id, window]), scheduleId: pointer.id, scheduleVersion: pointer.version,
                projectId: pointer.projectId, linkIds: pointer.linkIds, window, generatedAt: new Date(now).toISOString(), htmlHash: bytesHash(output.html), jsonHash: bytesHash(output.json) };
              const stage = fs.mkdtempSync(path.join(folder, '.writing-'));
              try {
                fs.writeFileSync(path.join(stage, 'report.html'), output.html, { flag: 'wx' });
                fs.writeFileSync(path.join(stage, 'report.json'), output.json, { flag: 'wx' });
                fs.writeFileSync(path.join(stage, 'manifest.json'), JSON.stringify(prepared, null, 2), { flag: 'wx' });
                fs.renameSync(stage, destination);
              } finally {
                if (fs.existsSync(stage) && path.dirname(fs.realpathSync(stage)) === fs.realpathSync(folder)) fs.rmSync(stage, { recursive: true });
              }
              manifest = prepared;
            }
            const next = { ...current, lastRunWindow: window, lastGeneratedAt: manifest.generatedAt, failureCount: 0, lastFailureWindow: null };
            const { contentHash: _ignored, ...payload } = next;
            void _ignored;
            this.write({ ...next, contentHash: digest(payload) });
            this.state.appendAudit({ id: 'report-run:' + manifest.runId, at: manifest.generatedAt,
              action: recovered ? 'report-schedule-reconciled' : 'report-schedule-generated',
              detail: JSON.stringify({ id: pointer.id, projectId: pointer.projectId, window, ...manifest }) });
            return true;
          });
          if (!committed || recovered) skipped.push(pointer.id);
          else generated.push(pointer.id);
        } catch (error) {
          const reason = error instanceof Error ? error.message : '报告生成失败';
          failed.push({ id: pointer.id, reason });
          this.state.transaction(() => {
            if (!lease()) return;
            const current = currentPointer();
            if (!current) return;
            const next = { ...current, failureCount: current.lastFailureWindow === window ? current.failureCount + 1 : 1, lastFailureWindow: window };
            const { contentHash: _ignored, ...payload } = next;
            void _ignored;
            this.write({ ...next, contentHash: digest(payload) });
            this.state.appendAudit({ id: randomUUID(), at: new Date(now).toISOString(), action: 'report-schedule-failed',
              detail: JSON.stringify({ id: pointer.id, projectId: pointer.projectId, window, reason }) });
          });
        }
      }
      return { generated, skipped, failed };
    } finally { this.state.releaseLease(RUN_LEASE_KEY, owner); }
  }
}
