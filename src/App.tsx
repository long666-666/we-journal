import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AudioLines, BarChart3, BookOpen, ClipboardList, ContactRound, FlaskConical, House, MessagesSquare, Network, RefreshCw, Search, Settings, Upload, X } from 'lucide-react';
import { mergeArchive, mergeStoredArchive, parseArchive, readArchive, readMoectDirectory } from './domain/archive';
import { demoArchive } from './domain/fixture';
import { backgroundKey, buildCharacterProfiles, describePair, readGenderSettings, saveGenderSettings, storeProfiles, type GenderSettings } from './domain/characterContext';
import { BackgroundEditor, BackgroundLibrary } from './features/background/Background';
import type { Archive } from './domain/types';
import { analysisMessages, demoContactEvents, readContactAnalysis, requestContactAnalysis, saveContactAnalysis, type ContactAnalysis, type DateRange } from './domain/contactEvents';
import Galaxy from './features/galaxy/Galaxy';
import Journal from './features/journal/Journal';
import { useBackgroundArt } from './features/journal/visualSync';
import { readJournalDraft } from './features/journal/draft';
import { startWorkflow, setWorkflowStep } from './domain/workflowLog';
import { estimateSelection } from './domain/journalEstimate';
import { Annual, ArchiveSearch, Chat, ContactProfile, Dashboard } from './features/overview/Overview';
import Library from './features/library/Library';
import { getBooks } from './features/library/books';
const SettingsPage = lazy(() => import('./features/settings/SettingsPage'));
const WorkflowLogsPage = lazy(() => import('./features/settings/WorkflowLogsPage'));
const Research = lazy(() => import('./features/research/Research'));
const Portraits = lazy(() => import('./features/portraits/Portraits'));
const ArchiveAssistant = lazy(() => import('./features/assistant/ArchiveAssistant'));

type View = 'home' | 'galaxy' | 'annual' | 'library' | 'journal' | 'chat' | 'contact' | 'search' | 'research' | 'portraits' | 'settings' | 'assistant';
type Route = { view: View; contactId?: string; messageId?: string };
type FileHandle = { getFile(): Promise<File>; name: string };
type FilePicker = (options: { multiple: boolean; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<FileHandle[]>;

const navigation = [
  { view: 'home', name: '首页', icon: House },
  { view: 'galaxy', name: '关系网', icon: Network },
  { view: 'annual', name: '年度报告', icon: BarChart3 },
  { view: 'library', name: '回忆册', icon: BookOpen },
  { view: 'search', name: '搜索', icon: Search },
  { view: 'assistant', name: '聊天助手', icon: MessagesSquare },
  { view: 'research', name: 'Skill 分析', icon: FlaskConical },
  { view: 'portraits', name: '人物画像', icon: ContactRound },
] as const;
const knownViews = new Set<string>([...navigation.map(({ view }) => view), 'journal', 'contact', 'chat', 'settings']);
const emptyArchive: Archive = { contacts: [], messages: [] };
const affinityKey = (id: string) => 'wejourney.affinity.v1.' + id;

function readAffinity(id: string) {
  try {
    const raw = localStorage.getItem(affinityKey(id));
    if (raw === null) return undefined;
    if (raw === 'null') return null;
    const number = Number(raw);
    return Number.isInteger(number) && number >= 0 && number <= 100 ? number : undefined;
  } catch {
    return undefined;
  }
}

function readRoute(): Route {
  try {
    const [view, contactId, messageId] = location.hash.slice(1).split('/').map(decodeURIComponent);
    return knownViews.has(view) ? { view: view as View, contactId, messageId } : { view: 'home' };
  } catch {
    return { view: 'home' };
  }
}

function navigate(view: View, contactId?: string, messageId?: string) {
  location.hash = [view, contactId, messageId].filter(Boolean).map(value => encodeURIComponent(value!)).join('/');
}

export default function App() {
  const [storedArchive, setArchive] = useState<Archive | null>();
  const archivePending = storedArchive === undefined;
  const profiles = useMemo(() => buildCharacterProfiles(storedArchive ?? demoArchive), [storedArchive]);
  const [backgroundId, setBackgroundId] = useState('');
  const [backgroundRevision, refreshBackground] = useState(0);
  const [affinities, setAffinities] = useState(() => new Map<string, number | null>());
  const [analyses, setAnalyses] = useState(() => new Map<string, ContactAnalysis>());
  const [profileStatus, setProfileStatus] = useState(() => new Map<string, string>());
  const profileJobs = useRef(new Map<string, AbortController>());
  const archive = useMemo(() => storedArchive ? {
    messages: storedArchive.messages,
    contacts: storedArchive.contacts.map(contact => {
      const value = affinities.has(contact.id) ? affinities.get(contact.id) : readAffinity(contact.id);
      return value === undefined ? contact : { ...contact, affinity: value ?? undefined };
    }),
  } : demoArchive, [storedArchive, affinities]);
  const [route, setRoute] = useState(readRoute);
  useBackgroundArt(!!storedArchive, route.view === 'journal' ? route.contactId : undefined);
  const [selectedId, setSelectedId] = useState('ayuan');
  const [autoSync, setAutoSync] = useState(false);
  const [notice, setNotice] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [sourceNames, setSourceNames] = useState<string[]>([]);
  const sourceHandles = useRef<FileHandle[]>([]);
  const sourceVersions = useRef(new Map<FileHandle, string>());
  const busy = useRef(false);
  const returnFromChat = useRef<Route>({ view: 'home' });
  const importInput = useRef<HTMLInputElement>(null);
  const importDirectoryInput = useRef<HTMLInputElement>(null);
  const importDialog = useRef<HTMLDialogElement>(null);
  const contact = archive.contacts.find(item => item.id === route.contactId);
  const backgroundContact = archive.contacts.find(item => item.id === backgroundId);
  const editorPair = profiles.get(backgroundId);
  const choices = useMemo(() => {
    try { return readGenderSettings(backgroundId || contact?.id || '', !storedArchive); }
    catch { return { self: '自动', other: '自动' } as GenderSettings; }
  }, [backgroundId, contact?.id, storedArchive, backgroundRevision]);
  const currentPair = contact ? profiles.get(contact.id) : undefined;
  const characterContext = currentPair ? describePair(currentPair, choices) : '';
  useEffect(() => {
    if (archivePending) return;
    try { storeProfiles(profiles, !storedArchive); }
    catch { setNotice('人物线索未能写入本机，本次仍可使用。'); }
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === backgroundKey(!storedArchive) + '.choices') refreshBackground(n => n + 1);
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [archivePending, storedArchive, profiles]);
  useEffect(() => { setBackgroundId(''); }, [route]);
  const contactMessages = useMemo(() => archive.messages.filter(item => item.contactId === route.contactId), [archive.messages, route.contactId]);
  const analysis = storedArchive && contact ? analyses.get(contact.id) ?? readContactAnalysis(contact.id) : undefined;
  const demoContact = !storedArchive && contact?.id === 'ayuan';
  const picker = (window as Window & { showOpenFilePicker?: FilePicker }).showOpenFilePicker;
  const origin = route.view === 'chat' ? returnFromChat.current.view : route.view;
  const activeView = origin === 'journal' ? 'library' : origin === 'contact' ? 'home' : origin;
  const currentBook = useMemo(() => route.view === 'journal' ? getBooks(archive, !storedArchive)
    .find(item => item.contact.id === route.contactId) : undefined, [archive, route, storedArchive]);

  useEffect(() => {
    let mounted = true;
    void readArchive().then(saved => {
      if (mounted) setArchive(saved);
    }, error => {
      if (!mounted) return;
      setArchive(null);
      setNotice(error instanceof Error ? error.message : '无法读取本地档案。');
    });
    return () => { mounted = false; };
  }, []);
  useEffect(() => {
    const changed = () => setRoute(readRoute());
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
  }, [route]);
  useEffect(() => {
    const jobs = profileJobs.current;
    return () => {
      for (const controller of jobs.values()) controller.abort();
      jobs.clear();
    };
  }, []);
  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(''), 6500);
    return () => window.clearTimeout(id);
  }, [notice]);
  useEffect(() => {
    if (importOpen) importDialog.current?.showModal();
    else importDialog.current?.close();
  }, [importOpen]);

  const commit = useCallback(async (incoming: Archive) => {
    const { archive: saved, added } = await mergeStoredArchive(incoming);
    setArchive(saved);
    return added;
  }, []);

  const importLocalArchive = useCallback(async (incoming: Archive) => {
    if (archivePending) throw Error('本地档案还在读取，请稍后再试。');
    if (busy.current) throw Error('档案正在更新，请等当前任务完成后再试。');
    busy.current = true;
    setUpdating(true);
    try {
      return await commit(incoming);
    } finally {
      busy.current = false;
      setUpdating(false);
    }
  }, [archivePending, commit]);

  const importFiles = useCallback(async (files: File[], fromMoectDirectory = false) => {
    if (!files.length || archivePending) return;
    if (busy.current) {
      setNotice('档案正在更新，完成后可以重新选择导入文件。');
      return;
    }
    busy.current = true;
    setUpdating(true);
    try {
      let incoming = emptyArchive;
      if (fromMoectDirectory) {
        incoming = await readMoectDirectory(files);
      } else {
        for (const file of files) incoming = mergeArchive(incoming, parseArchive(await file.text(), file.name));
      }
      const added = await commit(incoming);
      setImportOpen(false);
      const hasAvatars = fromMoectDirectory && incoming.contacts.some(person => person.avatar);
      setNotice((added ? `已导入 ${added.toLocaleString('zh-CN')} 条消息。` : '这些消息已在本地档案中。') +
        (hasAvatars ? '已同步好友头像。' : ''));
    } catch (error) {
      setNotice(error instanceof Error ? error.message : '导入失败，请检查文件格式。');
    } finally {
      busy.current = false;
      setUpdating(false);
    }
  }, [archivePending, commit]);

  const refresh = useCallback(async (quiet = false) => {
    if (archivePending || busy.current) return;
    const handles = sourceHandles.current;
    if (!handles.length) {
      if (!quiet) setNotice('请先连接一个本地聊天文件，再检查文件更新。');
      return;
    }
    busy.current = true;
    if (!quiet) setUpdating(true);
    try {
      let incoming = emptyArchive;
      const changes = new Map<FileHandle, string>();
      for (const handle of handles) {
        const file = await handle.getFile();
        const signature = `${file.lastModified}:${file.size}`;
        if (signature !== sourceVersions.current.get(handle)) {
          incoming = mergeArchive(incoming, parseArchive(await file.text(), file.name));
          changes.set(handle, signature);
        }
      }
      if (sourceHandles.current !== handles) return;
      const added = changes.size ? await commit(incoming) : 0;
      if (sourceHandles.current !== handles) return;
      for (const [handle, signature] of changes) sourceVersions.current.set(handle, signature);
      if (added || !quiet) setNotice(added ? `同步新增 ${added} 条消息。` : '本地档案已是最新。');
    } catch (error) {
      if (sourceHandles.current !== handles) return;
      setAutoSync(false);
      setNotice(error instanceof Error ? error.message : '读取本地文件失败，请重新连接。');
    } finally {
      busy.current = false;
      if (!quiet) setUpdating(false);
    }
  }, [archivePending, commit]);

  useEffect(() => {
    if (!autoSync) return;
    const id = window.setInterval(() => void refresh(true), 8000);
    return () => window.clearInterval(id);
  }, [autoSync, refresh]);

  async function connectFiles() {
    if (!picker || archivePending) return;
    if (busy.current) {
      setNotice('档案正在更新，完成后可以连接新的文件。');
      return;
    }
    try {
      const handles = await picker.call(window, {
        multiple: true,
        types: [{ description: '聊天档案', accept: { 'text/plain': ['.txt'], 'application/json': ['.json'], 'application/x-ndjson': ['.jsonl', '.ndjson'] } }],
      });
      if (!handles.length) return;
      if (busy.current) {
        setNotice('档案正在更新，完成后可以重新连接文件。');
        return;
      }
      sourceHandles.current = handles;
      sourceVersions.current.clear();
      setSourceNames(handles.map(handle => handle.name));
      setImportOpen(false);
      await refresh();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === 'AbortError')) {
        setNotice('浏览器无法连接文件，可使用「选择文件」导入。');
      }
    }
  }

  function disconnectFiles() {
    sourceHandles.current = [];
    sourceVersions.current.clear();
    setSourceNames([]);
    setAutoSync(false);
    setNotice('已断开文件连接，已导入的聊天仍可查看。');
  }

  function toggleSync() {
    if (!sourceHandles.current.length) {
      setImportOpen(true);
      return;
    }
    setAutoSync(!autoSync);
    if (!autoSync) void refresh();
  }

  function openChat(contactId: string, messageId?: string) {
    if (route.view !== 'chat') returnFromChat.current = route.view === 'journal' ? { view: 'journal', contactId } : route;
    navigate('chat', contactId, messageId);
  }

  function rememberAnalysis(contactId: string, result: ContactAnalysis) {
    setAnalyses(current => new Map(current).set(contactId, result));
    return saveContactAnalysis(contactId, result);
  }

  async function analyzeProfile(range: DateRange) {
    if (!contact || profileJobs.current.has(contact.id)) return;
    const selected = analysisMessages(contactMessages, range);
    const id = contact.id;
    const workflow = startWorkflow({contactId:id,bookTitle:contact.name+' · 我们之间的事',range,estimate:estimateSelection(selected,true)});
    setWorkflowStep(workflow,'analysis','running','整理 '+selected.length+' 条消息中的事件。');
    for(const step of ['prompt','image','layout'] as const) setWorkflowStep(workflow,step,'skipped','好友事件分析只整理文字。');
    const controller = new AbortController();
    profileJobs.current.set(id, controller);
    setProfileStatus(current => new Map(current).set(id, ''));
    let detail = '';
    try {
      const [{ loadPortrait }, { writingHints }] = await Promise.all([import('./domain/portraits'), import('./domain/portrait/recall')]);
      const memories = await loadPortrait(contact.id, !storedArchive, contactMessages);
      const result = await requestContactAnalysis(contact, selected, range, controller.signal, writingHints(memories, selected, range.end, characterContext));
      if (controller.signal.aborted) return;
      setWorkflowStep(workflow,'analysis','done','整理出 '+result.events.length+' 件事。');
      if (!rememberAnalysis(id, result)) detail = '分析已完成，本次结果暂时保留在当前页面会话中。';
    } catch (error) {
      if (controller.signal.aborted) return;
      detail = error instanceof Error ? error.message : '分析失败，请稍后重试。';
      setWorkflowStep(workflow,'analysis','failed',detail);
    } finally {
      if(controller.signal.aborted)setWorkflowStep(workflow,'analysis','skipped','分析已停止。');
      if (profileJobs.current.get(id) === controller) {
        profileJobs.current.delete(id);
        setProfileStatus(current => new Map(current).set(id, detail));
      }
    }
  }

  function updateAffinity(contactId: string, value: number | null) {
    setAffinities(current => new Map(current).set(contactId, value));
    try {
      localStorage.setItem(affinityKey(contactId), JSON.stringify(value));
    } catch {
      setNotice('本机存储不可用，好感度暂时保留在当前页面会话中。');
    }
  }

  const title = route.view === 'home' ? '和朋友聊过的这些年'
    : route.view === 'settings' ? (route.contactId === 'workflow-log' ? '后台日志' : '设置')
      : navigation.find(item => item.view === route.view)?.name
        ?? (contact?.kind === 'group' ? '群聊档案' : '好友档案');
  const home = <Dashboard archive={archive} demo={!storedArchive} onOpenContact={(id) => navigate('contact', id)} onOpenJournal={(id) => navigate('journal', id)} />;
  let page = home;
  const genderSummary = (id: string) => {
    const pair = profiles.get(id);
    if (!pair) return '';
    try { return describePair(pair, readGenderSettings(id, !storedArchive)); }
    catch { return describePair(pair); }
  };
  if (route.view === 'galaxy') page = <Galaxy archive={archive} genderSummary={genderSummary} demo={!storedArchive} selectedId={selectedId} onSelect={setSelectedId} onOpenContact={(id) => navigate('contact', id)} onOpenJournal={(id) => navigate('journal', id)} onChapter={(chapterId) => {
    if (selectedId) navigate('journal', selectedId, chapterId);
  }} />;
  if (route.view === 'annual' && !archivePending) page = <Annual archive={archive} demo={!storedArchive} onOpenContact={(id) => navigate('contact', id)} onOpenChat={openChat} />;
  if (route.view === 'search') page = <ArchiveSearch archive={archive} onOpenChat={openChat} />;
  if (route.view === 'assistant') page = <Suspense fallback={<div className="workspace" role="status">正在打开聊天助手…</div>}>
    {!archivePending && <ArchiveAssistant archive={archive} demo={!storedArchive}
      selectedId={route.contactId} tab={route.messageId} onSelect={(id, tab) => navigate('assistant', id, tab)}
      onAnalysis={rememberAnalysis} onOpenChat={openChat} onImport={() => setImportOpen(true)} />}
  </Suspense>;
  if (route.view === 'portraits') page = <Suspense fallback={<div className="workspace" role="status">正在打开人物画像…</div>}>
    <Portraits archive={archive} demo={!storedArchive} selectedId={route.contactId}
      onSelect={id => navigate('portraits', id)} onOpenChat={openChat} onImport={() => setImportOpen(true)}
      onOpenJournal={id => navigate('journal', id)} onBackground={setBackgroundId}
      genderSummary={genderSummary} />
  </Suspense>;
  if (route.view === 'research') page = <Suspense fallback={<div className="workspace" role="status">正在打开研究库…</div>}>
    {!archivePending && <Research archive={archive} demo={!storedArchive}
      tab={route.contactId} itemId={route.messageId} onOpenChat={openChat} onImport={() => setImportOpen(true)} />}
  </Suspense>;
  if (route.view === 'library') page = <Library archive={archive} demo={!storedArchive}
    onImport={() => setImportOpen(true)} onOpenJournal={(id) => navigate('journal', id)} />;
  if (route.view === 'contact' && contact) {
    const savedBook = readJournalDraft(contact.id, demoContact);
    const linkedEvents = savedBook?.sections.flatMap(section => section.eventIds ?? []) ?? (demoContact ? ['demo-qingdao'] : []);
    const isPrivate = contact.kind === 'private';
    page = <ContactProfile key={contact.id} contact={contact} messages={contactMessages}
      background={isPrivate && <section className="panel background-profile">
        <div><strong>人物背景</strong><span>{characterContext.replace('/self', '').replace('好友/other', '好友')}</span></div>
        <button className="button" type="button" onClick={() => setBackgroundId(contact.id)}>编辑背景</button>
        <button className="button" type="button" onClick={() => navigate('portraits', contact.id)}>查看人物画像</button>
      </section>}
      onOpenChat={(id) => openChat(contact.id, id)}
      onOpenJournal={isPrivate ? () => navigate('journal', contact.id) : undefined}
      events={demoContact ? demoContactEvents : analysis?.events}
      analysisRange={analysis?.range}
      analysisBusy={profileJobs.current.has(contact.id)}
      analysisNotice={profileStatus.get(contact.id)}
      onAnalyze={storedArchive && isPrivate ? (start, end) => void analyzeProfile({ start, end }) : undefined}
      affinity={contact.affinity}
      onAffinity={storedArchive && isPrivate ? value => updateAffinity(contact.id, value) : undefined}
      journalEventIds={linkedEvents}
      onOpenEventJournal={isPrivate ? eventId => navigate('journal', contact.id, eventId) : undefined}
    />;
  }
  if (route.view === 'journal' && contact?.kind === 'private') page = <Journal
    portraitDemo={!storedArchive} characterContext={characterContext} onBackground={() => setBackgroundId(contact.id)}
    shelfBook={currentBook}
    key={JSON.stringify([contact.id, route.messageId])} contact={contact} messages={contactMessages} demo={demoContact}
    analysis={analysis} analysisBusy={profileJobs.current.has(contact.id)} eventId={route.messageId}
    onAnalysis={result => rememberAnalysis(contact.id, result)} onOpenChat={openChat}
  />;
  if (route.view === 'chat' && contact) page = <Chat key={contact.id} contact={contact} messages={contactMessages} messageId={route.messageId} onBack={() => { const back = returnFromChat.current; navigate(back.view, back.contactId, back.messageId); }} backLabel={returnFromChat.current.view === 'journal' ? '返回回忆册' : returnFromChat.current.view === 'research' ? '返回研究报告' : returnFromChat.current.view === 'portraits' ? '返回人物画像' : returnFromChat.current.view === 'assistant' ? '返回聊天助手' : '返回'} />;
  if (((route.view === 'chat' || route.view === 'contact') && !contact) || (route.view === 'journal' && contact?.kind !== 'private')) {
    page = <section className="workspace"><h1>找不到这份档案</h1><a className="button" href="#home">返回首页</a></section>;
  }
  if (route.view === 'settings') {
    const showingLogs = route.contactId === 'workflow-log';
    page = <Suspense fallback={<div className="workspace" role="status">{showingLogs ? '正在打开后台日志…' : '正在打开设置…'}</div>}>
      {showingLogs ? <WorkflowLogsPage demo={!storedArchive} /> : <SettingsPage
        background={!archivePending && <BackgroundLibrary contacts={archive.contacts} demo={!storedArchive} onOpen={setBackgroundId} />}
        openGenerationLimits={route.contactId === 'generation-limits'}
        sourceNames={sourceNames}
        autoSync={autoSync}
        canConnect={Boolean(picker)}
        updating={updating || archivePending}
        onImport={() => setImportOpen(true)}
        onConnect={() => void connectFiles()}
        onRefresh={() => void refresh()}
        onDisconnect={disconnectFiles}
        onToggleSync={toggleSync}
        onLocalArchive={importLocalArchive}
        contactCount={storedArchive?.contacts.length ?? 0}
        messageCount={storedArchive?.messages.length ?? 0}
      />}
    </Suspense>;
  }

  return <div className="app-shell">
    <aside className="app-sidebar">
      <a className="wordmark" href="#home" aria-label="wejourney 首页"><AudioLines size={27} aria-hidden="true" /><span>wejourney</span></a>
      <nav aria-label="主导航">
        {navigation.map(({ view, name, icon: Icon }) => <a key={view} className={activeView === view ? 'is-active' : ''} aria-current={activeView === view ? 'page' : undefined} href={`#${view}`}><Icon size={22} aria-hidden="true" /><span>{name}</span></a>)}
      </nav>
      <div className="sidebar-utilities">
        <a className="settings-link" href="#settings/workflow-log" aria-current={route.view === 'settings' && route.contactId === 'workflow-log' ? 'page' : undefined}><ClipboardList size={21} aria-hidden="true" /><span>后台日志</span></a>
        <a className="settings-link" href="#settings" aria-current={route.view === 'settings' && route.contactId !== 'workflow-log' ? 'page' : undefined}><Settings size={21} aria-hidden="true" /><span>设置</span></a>
      </div>
    </aside>
    <main className={`app-main view-${route.view}`}>
      {!(route.view === 'journal' && contact?.kind === 'private' || route.view === 'chat' && contact || route.view === 'research' && route.contactId === 'report') && <header className="app-topbar">
        <div className="topbar-heading">
          <h1 className="topbar-title">{title}</h1>
          {route.view === 'library' && !archivePending && <span className="library-count">{archive.contacts.filter(person => person.kind === 'private').length} 本</span>}
          {storedArchive === null && (route.view !== 'settings' || route.contactId === 'workflow-log') && <span className="demo-label">演示档案</span>}
        </div>
        {route.view !== 'settings' && <div className="topbar-actions">
          <button className="button sync-button" type="button" role="switch" aria-checked={autoSync} disabled={archivePending} onClick={toggleSync}>实时同步<span className="switch-track" aria-hidden="true" /></button>
          <button type="button" className="button" disabled={updating || archivePending} onClick={() => void refresh()}><RefreshCw size={17} aria-hidden="true" /><span>更新数据</span></button>
          <button type="button" className="button accent-button" disabled={archivePending} onClick={() => setImportOpen(true)}><Upload size={18} aria-hidden="true" /><span>导入聊天</span></button>
        </div>}
      </header>}
      {archivePending && route.view !== 'settings' ? <section className="workspace" role="status">正在读取本地档案…</section> : page}
    </main>
    {backgroundContact && editorPair && <BackgroundEditor key={backgroundId} contact={backgroundContact}
      pair={editorPair} choices={choices} demo={!storedArchive} onClose={() => setBackgroundId('')}
      onSave={next => {
        saveGenderSettings(backgroundId, !storedArchive, next);
        refreshBackground(n => n + 1);
        setNotice('人物背景已保存。新提交的回忆册和配图将使用这份背景。');
      }} />}
    <dialog className="import-dialog panel" ref={importDialog} onClose={() => setImportOpen(false)}>
      <div className="dialog-title"><h2>导入聊天</h2><button type="button" className="icon-button" aria-label="关闭导入窗口" onClick={() => setImportOpen(false)}><X size={20} /></button></div>
      <p>支持 JSON、JSONL 和带日期的双人 TXT。Moect 的离线 HTML 归档可直接选择文件夹。</p>
      <div className="dialog-actions">
        <button type="button" className="button accent-button" disabled={updating} onClick={() => importInput.current?.click()}>选择文件</button>
        <button type="button" className="button" disabled={updating} onClick={() => importDirectoryInput.current?.click()}>选择 Moect 文件夹</button>
        {picker && <button type="button" className="button" disabled={updating} onClick={() => void connectFiles()}>连接本地文件</button>}
      </div>
      <p className="format-hint">选择包含 <code>index.html</code> 和聊天分片的完整 Moect 导出文件夹。</p>
      <p className="format-hint">Windows 微信 4.x 也可以到「设置 → 本机微信」直接抓取密钥并读取聊天记录，无需手动导出文件。</p>
      {importOpen && (updating || notice) && <p className="dialog-notice" role="status">{updating ? '正在读取聊天档案…' : notice}</p>}
      <input type="file" multiple accept=".txt,.json,.jsonl,.ndjson" hidden ref={importInput} onChange={event => {
        void importFiles(Array.from(event.currentTarget.files ?? []));
        event.currentTarget.value = '';
      }} />
      <input type="file" aria-label="Moect 导出文件夹" webkitdirectory="" multiple hidden ref={importDirectoryInput} onChange={event => {
        void importFiles(Array.from(event.currentTarget.files ?? []), true);
        event.currentTarget.value = '';
      }} />
    </dialog>
    {!importOpen && notice && <div className="toast" role="status">{notice}</div>}
  </div>;
}
