import { useEffect, useRef, useState, type FormEvent } from 'react';

const fields = [
  { key: 'imageConcurrency', label: '配图并发数', description: '同一本回忆册可以同时处理的章节数。保存后适用于排队中的章节。遇到限流可调低至 1 或 2。' },
  { key: 'maxMessages', label: '消息条数上限', description: '用于好友档案的一次分析。回忆册后台任务自动切块。' },
  { key: 'maxWindows', label: '文本窗口数上限', description: '用于好友档案的一次分析，聊天按文本长度分段。' },
  { key: 'maxEvents', label: '选材事件数上限', description: '好友档案与回忆册单次最多保留的事件数，实际入选数量由聊天内容决定。' },
] as const;

type Field = typeof fields[number]['key'];
type Limits = Record<Field, number>;
type Bounds = Record<Field, { min: number; max: number }>;
type Settings = { limits: Limits; bounds: Bounds; defaults: Limits };
type Draft = Record<Field, string>;
type Feedback = { error: boolean; text: string };

const endpoint = '/api/settings/generation';
const format = new Intl.NumberFormat('zh-CN');
const emptyDraft: Draft = { maxMessages: '', maxWindows: '', maxEvents: '', imageConcurrency: '' };

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}

function validNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function settingsFrom(value: unknown): Settings {
  const payload = asRecord(value);
  const limits = asRecord(payload?.limits);
  const defaults = asRecord(payload?.defaults);
  const bounds = asRecord(payload?.bounds);
  if (limits && defaults && bounds && fields.every(({ key }) => {
    const limit = limits[key];
    const initial = defaults[key];
    const range = asRecord(bounds[key]);
    return validNumber(limit) && validNumber(initial) && validNumber(range?.min) && validNumber(range?.max) &&
      range.min <= limit && limit <= range.max && range.min <= initial && initial <= range.max;
  })) return value as Settings;
  throw new Error('应用服务返回的生成上限格式无效。');
}

function asDraft(limits: Limits): Draft {
  return { maxMessages: String(limits.maxMessages), maxWindows: String(limits.maxWindows), maxEvents: String(limits.maxEvents), imageConcurrency: String(limits.imageConcurrency) };
}

async function requestSettings(signal: AbortSignal, next?: Limits) {
  const response = await fetch(endpoint, next ? {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(next),
    signal,
  } : { signal });
  const payload: unknown = await response.json().catch(() => null);
  if (response.ok) return settingsFrom(payload);
  const error = asRecord(payload)?.error;
  throw new Error(typeof error === 'string' ? error : '应用服务无法处理生成上限，请稍后重试。');
}

export default function GenerationLimits({ openOnEntry = false }: { openOnEntry?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState<Settings>();
  const [draft, setDraft] = useState(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reload, setReload] = useState(0);
  const [feedback, setFeedback] = useState<Feedback>();
  const [savedMessage, setSavedMessage] = useState('');
  const saveRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const request = new AbortController();
    requestSettings(request.signal).then(value => {
      if (request.signal.aborted) return;
      setSettings(value);
      setDraft(asDraft(value.limits));
    }).catch(error => {
      if (!request.signal.aborted) setFeedback({ error: true, text: error instanceof Error ? error.message : '读取生成上限失败。' });
    }).finally(() => {
      if (!request.signal.aborted) setLoading(false);
    });
    return () => request.abort();
  }, [reload]);

  useEffect(() => () => saveRequest.current?.abort(), []);
  useEffect(() => {
    if (openOnEntry && dialog.current && !dialog.current.open) dialog.current.showModal();
  }, [openOnEntry]);

  function openDialog() {
    if (settings) {
      setDraft(asDraft(settings.limits));
      setFeedback(undefined);
    }
    setSavedMessage('');
    if (!dialog.current?.open) dialog.current?.showModal();
  }

  function retry() {
    setLoading(true);
    setFeedback(undefined);
    setReload(value => value + 1);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings || saveRequest.current) return;
    const proposed = {
      imageConcurrency: Number(draft.imageConcurrency),
      maxMessages: Number(draft.maxMessages),
      maxWindows: Number(draft.maxWindows),
      maxEvents: Number(draft.maxEvents),
    };
    if (!fields.every(({ key }) => Number.isSafeInteger(proposed[key]) &&
      proposed[key] >= settings.bounds[key].min && proposed[key] <= settings.bounds[key].max)) {
      setFeedback({ error: true, text: '请按各字段的允许范围填写整数。' });
      return;
    }

    const request = new AbortController();
    saveRequest.current = request;
    setSaving(true);
    setFeedback(undefined);
    try {
      const updated = await requestSettings(request.signal, proposed);
      if (request.signal.aborted) return;
      setSettings(updated);
      setDraft(asDraft(updated.limits));
      setSavedMessage('已保存。排队中的配图将使用新并发数，正在生成的章节不受影响。');
      dialog.current?.close();
    } catch (error) {
      if (!request.signal.aborted) setFeedback({ error: true, text: error instanceof Error ? error.message : '保存生成上限失败。' });
    } finally {
      if (saveRequest.current === request) {
        saveRequest.current = null;
        if (!request.signal.aborted) setSaving(false);
      }
    }
  }

  return <section id="generation-limits" className="panel preferences-card" aria-labelledby="generation-limits-heading">
    <header className="preferences-card-header preferences-limit-header">
      <div>
        <h2 id="generation-limits-heading">生成上限</h2>
        <p>调整回忆册的配图并发数、选材数量和好友档案的分析范围。</p>
      </div>
      <button type="button" className="button" onClick={openDialog}>调整上限</button>
    </header>
    {settings && <p className="preferences-limit-summary">
      <span>同时配图 <b>{settings.limits.imageConcurrency}</b> 章</span>
      <span><b>{format.format(settings.limits.maxMessages)}</b> 条消息</span>
      <span><b>{format.format(settings.limits.maxWindows)}</b> 个窗口</span>
      <span><b>{format.format(settings.limits.maxEvents)}</b> 件事件</span>
    </p>}
    {savedMessage && <p className="preferences-feedback" role="status">{savedMessage}</p>}
    <dialog ref={dialog} className="preferences-limit-dialog panel" aria-labelledby="generation-limits-dialog-heading"
      onCancel={event => { if (saving) event.preventDefault(); }}>
      <form className="preferences-form" onSubmit={save}>
        <h2 id="generation-limits-dialog-heading">调整生成上限</h2>
        <p className="preferences-limit-intro">提高上限可处理更大的聊天范围，模型请求和等待时间也可能增加。</p>
        {loading && <p className="preferences-feedback" role="status">正在读取生成上限…</p>}
        {settings && fields.map(({ key, label, description }) => <label key={key} className="preferences-field preferences-limit-field">
          <span><strong>{label}</strong><small>{description}</small>
            <small>可填 {format.format(settings.bounds[key].min)}–{format.format(settings.bounds[key].max)}，默认 {format.format(settings.defaults[key])}。</small></span>
          <input type="number" required step={1} min={settings.bounds[key].min} max={settings.bounds[key].max}
            value={draft[key]} disabled={saving} aria-label={label}
            onChange={event => { setDraft(current => ({ ...current, [key]: event.target.value })); setFeedback(undefined); }} />
        </label>)}
        {feedback && <p className={feedback.error ? 'preferences-feedback is-error' : 'preferences-feedback'}
          role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
        <footer className="preferences-form-footer">
          <button type="button" className="button" disabled={saving} onClick={() => dialog.current?.close()}>取消</button>
          {settings ? <>
            <button type="button" className="button" disabled={saving} onClick={() => {
              setDraft(asDraft(settings.defaults));
              setFeedback({ error: false, text: '已填入默认值，保存后生效。' });
            }}>恢复默认值</button>
            <button type="submit" className="button accent-button" disabled={saving}>{saving ? '正在保存' : '保存上限'}</button>
          </> : !loading && <button type="button" className="button" onClick={retry}>重新读取</button>}
        </footer>
      </form>
    </dialog>
  </section>;
}
