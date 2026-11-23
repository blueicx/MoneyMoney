import { createHash, randomUUID } from 'node:crypto';
import type { ResearchWorkflowDefinition, ResearchWorkflowStep } from './research-workflow-definition';

export type WorkflowStepOutcome =
  | { status: 'completed'; outputHash: string; message: string }
  | { status: 'failed'; message: string };
export type WorkflowCommand =
  | { action: 'pause' | 'resume'; reason: string }
  | { action: 'step'; stepId: string; outcome: WorkflowStepOutcome };
export interface WorkflowEvent {
  revision: number;
  previousHash: string;
  actor: string;
  at: string;
  command: WorkflowCommand;
  contentHash: string;
}
interface WorkflowRunIdentity {
  schemaVersion: 1;
  id: string;
  definitionHash: string;
  actor: string;
  createdAt: string;
}
export interface ResearchWorkflowRun extends WorkflowRunIdentity {
  identityHash: string;
  events: WorkflowEvent[];
}
type RunState = 'ready' | 'blocked' | 'paused' | 'completed' | 'budget-exhausted';
type StepStatus = 'pending' | 'failed' | 'completed';
interface RunStep {
  id: string;
  status: StepStatus;
  attempts: number;
  lastEventHash: string | null;
  outputHash: string | null;
  message: string | null;
}
export interface WorkflowRunView {
  state: RunState;
  revision: number;
  remainingAttempts: number;
  headHash: string;
  lastEventAt: string;
  steps: RunStep[];
  readyStepIds: string[];
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hashPattern = /^[a-f0-9]{64}$/;
const runIdPattern = /^workflow_run_[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function time(value: unknown): value is string {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
function boundedText(text: unknown, max: number): text is string {
  return typeof text === 'string' && !!text.trim() && text.length <= max;
}
function exactFields(value: unknown, expected: string[]): boolean {
  return !!value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key));
}

export function createWorkflowRun(definition: ResearchWorkflowDefinition, actor: string, createdAt: string): ResearchWorkflowRun {
  if (!boundedText(actor, 200) || !time(createdAt) || !hashPattern.test(definition.contentHash)) throw new Error('流程运行身份或时间无效');
  const identity = { schemaVersion: 1 as const, id: 'workflow_run_' + randomUUID(), definitionHash: definition.contentHash, actor, createdAt };
  return { ...identity, identityHash: hash(identity), events: [] };
}

function validateCommand(command: WorkflowCommand) {
  if (command?.action === 'pause' || command?.action === 'resume') {
    if (!exactFields(command, ['action', 'reason']) || !boundedText(command.reason, 1000)) throw new Error('暂停或恢复须明确填写理由');
    return;
  }
  if (command?.action !== 'step' || !exactFields(command, ['action', 'stepId', 'outcome'])) throw new Error('流程操作无效');
  const result = command.outcome;
  if (!result || !boundedText(result.message, 1000) ||
      (result.status === 'completed' ? !exactFields(result, ['status', 'outputHash', 'message']) || !hashPattern.test(result.outputHash) :
        result.status !== 'failed' || !exactFields(result, ['status', 'message']))) throw new Error('步骤结果不可核验');
}

function assertAllowed(state: RunState, command: WorkflowCommand, steps: Map<string, RunStep>, definition: Map<string, ResearchWorkflowStep>) {
  validateCommand(command);
  if (state === 'completed') throw new Error('流程已完成');
  if (state === 'budget-exhausted') throw new Error('流程尝试预算不足');
  if (state === 'paused' && command.action !== 'resume') throw new Error('流程已暂停');
  if (state !== 'paused' && command.action === 'resume') throw new Error('只有已暂停的流程可恢复');
  if (command.action !== 'step') return;
  const step = definition.get(command.stepId);
  if (!step || steps.get(step.id)!.status === 'completed') throw new Error('流程步骤不存在或已完成');
  if (step.dependsOn.some(id => steps.get(id)!.status !== 'completed')) throw new Error('流程步骤仍有未完成依赖');
}

/** Verifies and folds the saved event chain; no adapters or execution dependencies are involved. */
export function projectWorkflowRun(definition: ResearchWorkflowDefinition, run: ResearchWorkflowRun): WorkflowRunView {
  const { identityHash, events, ...identity } = run;
  if (!exactFields(identity, ['schemaVersion', 'id', 'definitionHash', 'actor', 'createdAt']) ||
      identity.schemaVersion !== 1 || !runIdPattern.test(identity.id) || identity.definitionHash !== definition.contentHash ||
      !boundedText(identity.actor, 200) || !time(identity.createdAt) || identityHash !== hash(identity)) {
    throw new Error('运行身份或固定流程定义 Hash 无效');
  }
  if (!Array.isArray(events) || events.length > 256) throw new Error('流程运行事件超过容量');
  const byId = new Map(definition.steps.map(step => [step.id, step]));
  const steps = new Map(definition.order.map(id => [id, { id, status: 'pending', attempts: 0, lastEventHash: null, outputHash: null, message: null } as RunStep]));
  let state: RunState = 'ready', remainingAttempts = definition.attemptBudget, headHash = identityHash, lastEventAt = identity.createdAt;
  let paused = false, incomplete = steps.size, failed = 0;
  for (const [index, event] of events.entries()) {
    if (!exactFields(event, ['revision', 'previousHash', 'actor', 'at', 'command', 'contentHash'])) throw new Error('流程事件字段不可核验');
    const { contentHash, ...body } = event;
    if (body.revision !== index + 1 || body.previousHash !== headHash || contentHash !== hash(body)) throw new Error('流程运行事件 Hash 链不可核验');
    if (!boundedText(body.actor, 200) || !time(body.at) || body.at < lastEventAt) throw new Error('流程事件身份或时间顺序无效');
    assertAllowed(state, body.command, steps, byId);
    const command = body.command;
    if (command.action === 'step') {
      const step = steps.get(command.stepId)!, outcome = command.outcome;
      if (step.status === 'failed') failed--;
      step.status = outcome.status;step.attempts++;remainingAttempts--;
      step.outputHash = outcome.status === 'completed' ? outcome.outputHash : null;
      if (step.status === 'completed') incomplete--;else failed++;
      step.message = outcome.message;step.lastEventHash = contentHash;
    } else paused = command.action === 'pause';
    headHash = contentHash;lastEventAt = body.at;
    state = !incomplete ? 'completed' : remainingAttempts < incomplete ? 'budget-exhausted' : paused ? 'paused' : failed ? 'blocked' : 'ready';
  }
  const readyStepIds = state === 'paused' || state === 'completed' || state === 'budget-exhausted' ? [] : definition.order.filter(id =>
    steps.get(id)!.status !== 'completed' && byId.get(id)!.dependsOn.every(key => steps.get(key)!.status === 'completed'));
  return { state, revision: events.length, remainingAttempts, headHash, lastEventAt, steps: [...steps.values()], readyStepIds };
}

/** Constructs a server-verified event for explicit persistence by the store. */
export function appendWorkflowEvent(definition: ResearchWorkflowDefinition, run: ResearchWorkflowRun, command: WorkflowCommand,
  actor: string, at: string): ResearchWorkflowRun {
  const previous = projectWorkflowRun(definition, run);
  if (previous.revision >= 256) throw new Error('流程运行事件超过容量');
  if (!boundedText(actor, 200) || !time(at) || at < previous.lastEventAt) throw new Error('流程事件身份或时间无效');
  assertAllowed(previous.state, command, new Map(previous.steps.map(step => [step.id, step])), new Map(definition.steps.map(step => [step.id, step])));
  const body = { revision: previous.revision + 1, previousHash: previous.headHash, actor, at, command: structuredClone(command) };
  return { ...run, events: [...run.events, { ...body, contentHash: hash(body) }] };
}
