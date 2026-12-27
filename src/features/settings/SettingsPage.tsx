import { useEffect, useState, type FormEvent } from 'react';
import { Database, FolderOpen, Info, RefreshCw, SlidersHorizontal, Unplug } from 'lucide-react';
import type { Archive } from '../../domain/types';
import AboutProject from './AboutProject';
import GenerationLimits from './GenerationLimits';
import LocalWechatCard from './LocalWechatCard';
import ResearchOptions from '../research/ResearchOptions';
import './settings.css';

interface SettingsPageProps {
  background?: React.ReactNode;
  sourceNames: string[];
  autoSync: boolean;
  canConnect: boolean;
  updating: boolean;
  onImport: () => void;
  onConnect: () => void;
  onRefresh: () => void;
  onDisconnect: () => void;
  onToggleSync: () => void;
  onLocalArchive: (archive: Archive) => Promise<number>;
  contactCount: number;
  messageCount: number;
  openGenerationLimits?: boolean;
}

interface ModelSettings {
  endpoint: string;
  model: string;
  hasKey: boolean;
  configured: boolean;
}

type Status = { type: 'success' | 'error'; text: string };
type Operation = 'save' | 'test';

const apiCards = {
  text: {
    title: '模型 API',
    description: '连接兼容 Chat Completions 的模型服务。连接测试只发送示例消息。生成初稿会发送所选会话，从参考图创建版式需要模型支持读图。',
    url: '/api/settings/model',
    path: '/chat/completions',
    test: true,
  },
  image: {
    title: '生图 API',
    description: '连接兼容 Images Generations 的服务，为回忆册生成插画或版式参考图。',
    url: '/api/settings/image',
    path: '/images/generations',
    test: false,
  },
} as const;

const emptyModel: ModelSettings = { endpoint: '', model: '', hasKey: false, configured: false };
const countFormat = new Intl.NumberFormat('zh-CN');
const settingsSections = [
  { id: 'data', title: '数据与微信', hint: '档案、同步与本机微信', icon: Database },
  { id: 'models', title: '模型与生成', hint: '接口、预算与人物背景', icon: SlidersHorizontal },
  { id: 'about', title: '关于项目', hint: '版本、更新与 GitHub', icon: Info },
] as const;
type SettingsSection = typeof settingsSections[number]['id'];

async function fetchSettings(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
  const payload: unknown = await response.json().catch(() => null);

  if (!response.ok || payload === null) {
    const error = payload && typeof payload === 'object' && 'error' in payload ? payload.error : null;
    throw new Error(typeof error === 'string' ? error : '无法读取模型 API 设置，请检查应用服务。');
  }

  return payload;
}

function readModelSettings(value: unknown): ModelSettings {
  if (!value || typeof value !== 'object' ||
    !('endpoint' in value) || typeof value.endpoint !== 'string' ||
    !('model' in value) || typeof value.model !== 'string' ||
    !('hasKey' in value) || typeof value.hasKey !== 'boolean' ||
    !('configured' in value) || typeof value.configured !== 'boolean') {
    throw new Error('应用服务返回的模型设置格式无效。');
  }

  return { endpoint: value.endpoint, model: value.model, hasKey: value.hasKey, configured: value.configured };
}

function errorText(error: unknown, fallback: string) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : fallback;
}

function normalizedEndpoint(value: string, suffix: string) {
  try {
    const url = new URL(value.trim());
    const path = url.pathname.replace(/\/+$/, '');
    url.pathname = !path ? '/v1' + suffix :
      /\/v\d+(?:beta\d*)?$/i.test(path) ? path + suffix : path;
    return url.href;
  } catch {
    return '';
  }
}

function ModelApiCard({ kind }: { kind: keyof typeof apiCards }) {
  const card = apiCards[kind];
  const headingId = 'preferences-model-' + kind;
  const keyId = 'preferences-api-key-' + kind;
  const [saved, setSaved] = useState(emptyModel);
  const [endpoint, setEndpoint] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [loading, setLoading] = useState(true);
  const [operation, setOperation] = useState<Operation | null>(null);
  const [status, setStatus] = useState<Status | null>(null);
  const busy = loading || operation !== null;
  const sameEndpoint = normalizedEndpoint(endpoint, card.path) === saved.endpoint;
  const existingKey = saved.hasKey && sameEndpoint;

  useEffect(() => {
    const controller = new AbortController();
    fetchSettings(card.url, { signal: controller.signal })
      .then(readModelSettings)
      .then(settings => {
        if (controller.signal.aborted) return;
        setSaved(settings);
        setEndpoint(settings.endpoint);
        setModel(settings.model);
      })
      .catch(error => {
        if (!controller.signal.aborted) setStatus({ type: 'error', text: errorText(error, '无法连接应用服务。') });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => controller.abort();
  }, [card.url]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const action = card.test && submitter instanceof HTMLButtonElement && submitter.value === 'test' ? 'test' : 'save';
    const newKey = apiKey.trim();
    const payload = {
      endpoint: endpoint.trim(),
      model: model.trim(),
      ...(newKey ? { apiKey: newKey } : {}),
      ...(existingKey && clearKey && !newKey ? { clearKey: true } : {}),
    };
    setOperation(action);
    setStatus(null);

    try {
      const result = await fetchSettings(action === 'test' ? card.url + '/test' : card.url, {
        method: action === 'test' ? 'POST' : 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      if (action === 'test') {
        if (!result || typeof result !== 'object' || !('ok' in result) || result.ok !== true) {
          throw new Error('未收到模型服务的连接确认。');
        }
        setStatus({ type: 'success', text: '连接测试通过。' });
        return;
      }

      const settings = readModelSettings(result);
      setSaved(settings);
      setEndpoint(settings.endpoint);
      setModel(settings.model);
      setApiKey('');
      setClearKey(false);
      setStatus({ type: 'success', text: kind === 'image' ? '生图设置已保存。' : '模型设置已保存。' });
    } catch (error) {
      setStatus({ type: 'error', text: errorText(error, '无法连接应用服务。') });
    } finally {
      setOperation(null);
    }
  }

  return <section className="panel preferences-card" aria-labelledby={headingId}>
    <header className="preferences-card-header">
      <div>
        <h2 id={headingId}>{card.title}</h2>
        <p>{card.description}</p>
      </div>
      <span className={saved.configured ? 'preferences-state is-configured' : 'preferences-state'}>
        {loading ? '读取中' : saved.configured ? '已配置' : '未配置'}
      </span>
    </header>
    <form className="preferences-form" onSubmit={submit}>
      <label className="preferences-field">
        <span><strong>接口地址</strong><small>基础地址或完整接口地址</small></span>
        <input type="url" name="endpoint" value={endpoint} required maxLength={500} disabled={busy} autoComplete="off" spellCheck={false}
          placeholder={`https://api.example.com/v1${card.path}`}
          onChange={event => { setEndpoint(event.target.value); setClearKey(false); setStatus(null); }} />
      </label>
      <label className="preferences-field">
        <span><strong>模型名称</strong><small>服务商提供的模型 ID</small></span>
        <input type="text" name="model" value={model} required maxLength={200} disabled={busy} autoComplete="off" spellCheck={false}
          onChange={event => { setModel(event.target.value); setStatus(null); }} />
      </label>
      <div className="preferences-field preferences-key-row">
        <label htmlFor={keyId}><strong>API 密钥</strong><small>{existingKey ? '留空以沿用已保存的密钥' : '按模型服务的鉴权要求填写'}</small></label>
        <div className="preferences-key-field">
          <input id={keyId} type="password" name="apiKey" value={apiKey} maxLength={4096} disabled={busy}
            autoComplete="new-password" spellCheck={false} placeholder={existingKey ? '••••••••' : undefined}
            onChange={event => { setApiKey(event.target.value); setClearKey(false); setStatus(null); }} />
          {existingKey && !apiKey.trim() && <label className="preferences-key-clear">
            <input type="checkbox" checked={clearKey} disabled={busy} onChange={event => { setClearKey(event.target.checked); setStatus(null); }} />
            清除已保存的密钥
          </label>}
        </div>
      </div>
      <footer className="preferences-form-footer">
        {status && <p className={status.type === 'error' ? 'preferences-feedback is-error' : 'preferences-feedback'}
          role={status.type === 'error' ? 'alert' : 'status'}>{status.text}</p>}
        <div className="preferences-actions">
          <button type="submit" className="button accent-button" value="save" disabled={busy}>{operation === 'save' ? '正在保存' : '保存设置'}</button>
          {card.test && <button type="submit" className="button" value="test" disabled={busy}>{operation === 'test' ? '正在测试' : '测试连接'}</button>}
        </div>
      </footer>
    </form>
  </section>;
}

export default function SettingsPage({
  sourceNames, autoSync, canConnect, updating, onImport, onConnect, onRefresh, onDisconnect, onToggleSync, contactCount, messageCount,
  onLocalArchive, openGenerationLimits, background,
}: SettingsPageProps) {
  const connected = sourceNames.length > 0;
  const [section, setSection] = useState<SettingsSection>(openGenerationLimits ? 'models' : 'data');

  useEffect(() => {
    if (openGenerationLimits) setSection('models');
  }, [openGenerationLimits]);

  return <div className="workspace preferences-page">
    <nav className="preferences-tabs" aria-label="设置分类">
      {settingsSections.map(({ id, title, hint, icon: Icon }) => <button key={id} type="button" className="preferences-tab"
        aria-pressed={section === id} onClick={() => setSection(id)}>
        <span className="preferences-tab__icon" aria-hidden="true"><Icon size={19} /></span>
        <span className="preferences-tab__text"><strong>{title}</strong><small>{hint}</small></span>
      </button>)}
    </nav>

    {section === 'data' && <div className="preferences-section" aria-label="数据与微信">
      <section className="panel preferences-card" aria-labelledby="preferences-data">
      <header className="preferences-card-header">
        <div><h2 id="preferences-data">数据与目录</h2><p>管理当前浏览器中的档案和已连接的聊天导出文件。</p></div>
      </header>
      <dl className="preferences-data">
        <div className="preferences-data-row">
          <dt><strong>聊天档案</strong><small>浏览器本地存储</small></dt>
          <dd className="preferences-data-value">{countFormat.format(contactCount)} 位联系人 <span>·</span> {countFormat.format(messageCount)} 条消息</dd>
          <dd className="preferences-actions"><button type="button" className="button" disabled={updating} onClick={onImport}>导入聊天</button></dd>
        </div>
        <div className="preferences-data-row">
          <dt><strong>同步来源</strong><small>适用于持续更新的导出文件</small></dt>
          <dd className="preferences-data-value">
            {connected ? <ul className="preferences-filenames">{sourceNames.map((name, index) => <li key={name + ':' + index}>{name}</li>)}</ul> : <span>尚未连接文件</span>}
          </dd>
          <dd className="preferences-actions">
            {canConnect && <button type="button" className="button" disabled={updating} onClick={onConnect}><FolderOpen size={16} aria-hidden="true" />{connected ? '更换文件' : '连接文件'}</button>}
            {connected && <>
              <button type="button" className="button" disabled={updating} onClick={onRefresh}><RefreshCw size={16} aria-hidden="true" />立即检查</button>
              <button type="button" className="button preferences-disconnect" disabled={updating} onClick={onDisconnect}><Unplug size={16} aria-hidden="true" />断开</button>
            </>}
          </dd>
        </div>
        {(canConnect || connected) && <div className="preferences-data-row preferences-sync-row">
          <dt><strong>实时同步</strong><small>{connected ? '每 8 秒检查已连接文件' : '连接文件后可启用'}</small></dt>
          <dd className="preferences-actions">
            <button type="button" className="button sync-button" role="switch" aria-label="实时同步" aria-checked={autoSync}
              disabled={updating || !connected} onClick={onToggleSync}>
              <span>{autoSync ? '已开启' : '已关闭'}</span><span className="switch-track" aria-hidden="true" />
            </button>
          </dd>
        </div>}
      </dl>
      {!canConnect && <p className="preferences-muted-note">此浏览器可通过「导入聊天」读取文件。</p>}
      </section>
      <LocalWechatCard onArchive={onLocalArchive} busy={updating} />
    </div>}

    {section === 'models' && <div className="preferences-section" aria-label="模型与生成">
      <ModelApiCard kind="text" />
      <ModelApiCard kind="image" />
      <GenerationLimits openOnEntry={openGenerationLimits} />
      <section className="panel preferences-card" aria-labelledby="preferences-research">
        <header className="preferences-card-header">
          <div><h2 id="preferences-research">Skill 分析 · 研究预算</h2>
            <p>阅读、抽读规划、专题查证、补查和写作审稿共用一份研究预算。设置保存在此浏览器，下次运行时生效。</p></div>
        </header>
        <ResearchOptions />
      </section>
      {background}
    </div>}

    {section === 'about' && <div className="preferences-section" aria-label="关于项目">
      <AboutProject />
    </div>}
  </div>;
}
