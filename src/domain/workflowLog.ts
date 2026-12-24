import type { WorkEstimate } from './workEstimate';
export const workflowSteps = ['analysis', 'prompt', 'image', 'layout'] as const;

export type WorkflowStep = typeof workflowSteps[number];
export type WorkflowStepStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';

type WorkflowRange = { start: string; end: string };
type WorkflowContext = {
  contactId: string;
  jobId?: string;
  bookTitle: string;
  chapterTitle?: string;
  range?: WorkflowRange;
  estimate?: WorkEstimate;
};

export type WorkflowStepLog = {
  status: WorkflowStepStatus;
  summary?: string;
  details?: string;
  startedAt?: number;
  finishedAt?: number;
};

export type WorkflowLog = WorkflowContext & {
  id: string;
  createdAt: number;
  steps: Record<WorkflowStep, WorkflowStepLog>;
  preview?: string;
};

const storageKey = 'wejourney.journal-workflow-logs.v1';
const maxLogs = 24;
const statuses = new Set<unknown>(['pending', 'running', 'done', 'failed', 'skipped']);
const listeners = new Set<(logs: WorkflowLog[]) => void>();
let memory: WorkflowLog[] | undefined;
let storageWriteFailed = false;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isStepLog(value: unknown): value is WorkflowStepLog {
  return isRecord(value) && statuses.has(value.status)
    && (value.summary === undefined || typeof value.summary === 'string')
    && (value.details === undefined || typeof value.details === 'string')
    && (value.startedAt === undefined || Number.isFinite(value.startedAt))
    && (value.finishedAt === undefined || Number.isFinite(value.finishedAt));
}

function isPreview(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 24_576
    && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value);
}

function isWorkflowLog(value: unknown): value is WorkflowLog {
  if (!isRecord(value) || !isRecord(value.steps)) return false;
  const steps = value.steps;
  const range = value.range;
  return typeof value.id === 'string' && typeof value.contactId === 'string' && typeof value.bookTitle === 'string'
    && (value.jobId === undefined || typeof value.jobId === 'string')
    && Number.isFinite(value.createdAt) && (value.chapterTitle === undefined || typeof value.chapterTitle === 'string')
    && (range === undefined || (isRecord(range) && typeof range.start === 'string' && typeof range.end === 'string'))
    && workflowSteps.every(step => isStepLog(steps[step]))
    && (value.preview === undefined || isPreview(value.preview));
}

function readStorage() {
  if (storageWriteFailed) return memory ?? [];
  try {
    const decoded: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(decoded)) return decoded.filter(isWorkflowLog).slice(0, maxLogs);
  } catch {
    // The current browser tab can still display logs when persistent storage is unavailable.
  }
  return memory ?? [];
}

export function readWorkflows(): WorkflowLog[] {
  return memory ??= readStorage();
}

function publish(logs: WorkflowLog[]) {
  memory = logs;
  for (const listener of listeners) listener(logs);
}

function persist(logs: WorkflowLog[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(logs));
    storageWriteFailed = false;
  } catch {
    // Keep step updates visible in the current tab.
    storageWriteFailed = true;
  }
  publish(logs);
}

function storageChanged(event: StorageEvent) {
  if (event.key === storageKey || event.key === null) publish(readStorage());
}

export function subscribeWorkflows(listener: (logs: WorkflowLog[]) => void) {
  listeners.add(listener);
  if (listeners.size === 1) window.addEventListener('storage', storageChanged);
  // Refresh storage when returning to settings, including edits from a second tab.
  publish(readStorage());
  return () => {
    listeners.delete(listener);
    if (!listeners.size) window.removeEventListener('storage', storageChanged);
  };
}

function logText(value: string | undefined, limit: number) {
  return value?.replace(/data:image\/[\w+.-]+;base64,[A-Za-z0-9+/=\s]+/gi, '[图片数据]')
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[密钥已隐藏]')
    .trim().slice(0, limit) || undefined;
}

export function startWorkflow({ contactId, jobId, bookTitle, chapterTitle, range, estimate }: WorkflowContext): string {
  const id = crypto.randomUUID();
  const steps = {
    analysis: { status: 'pending' },
    prompt: { status: 'pending' },
    image: { status: 'pending' },
    layout: { status: 'pending' },
  } satisfies WorkflowLog['steps'];
  const run = {
    id, contactId, jobId, createdAt: Date.now(), steps, range, estimate,
    bookTitle: logText(bookTitle, 100) ?? '回忆册',
    chapterTitle: logText(chapterTitle, 100),
  };
  persist([run, ...readStorage()].slice(0, maxLogs));
  return id;
}

export function updateWorkflow(id: string, patch: Partial<Pick<WorkflowLog, 'bookTitle' | 'chapterTitle' | 'range' | 'preview' | 'estimate'>>) {
  const logs = readStorage();
  const record = logs.find(run => run.id === id);
  if (!record) return;
  const next: WorkflowLog = {
    ...record, ...patch,
    bookTitle: logText(patch.bookTitle ?? record.bookTitle, 100) ?? record.bookTitle,
    chapterTitle: logText(patch.chapterTitle ?? record.chapterTitle, 100),
    preview: isPreview(patch.preview) ? patch.preview : record.preview,
  };
  persist(logs.map(run => run.id === id ? next : run));
}

export function setWorkflowStep(
  id: string, step: WorkflowStep, status: WorkflowStepStatus, summary?: string, details?: string,
) {
  const logs = readStorage();
  const record = logs.find(run => run.id === id);
  if (!record) return;
  const previous = record.steps[step];
  const now = Date.now();
  const next: WorkflowStepLog = {
    status,
    summary: logText(summary, 350) ?? previous.summary,
    details: logText(details, 2200) ?? previous.details,
    startedAt: status === 'running' ? now : previous.startedAt,
    finishedAt: status === 'done' || status === 'failed' || status === 'skipped' ? now : undefined,
  };
  persist(logs.map(run => run.id === id ? { ...run, steps: { ...run.steps, [step]: next } } : run));
}
