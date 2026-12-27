import { useEffect, useState, useSyncExternalStore } from 'react';
import { portraitJobs, stopPortrait, watchPortraitJobs } from '../../domain/portrait/jobs';
import { readLogs, subscribe, cancelRun } from '../../domain/research/runner';
import { journalJobLabel, listJournalJobs, readJournalJobOptions, type JournalJob } from '../../domain/journalJobs';
import { listStoryVisualJobs, readStoryVisualJob, readVisualChapter, visualJobStateLabel, visualStepLabels, visualQueueSummary,
  type StoryVisualJob } from '../../domain/storyVisualJobs';
import { isImageResponse } from '../../domain/journalTheme';
import { formatDuration, formatWorkEstimate, readVisualEstimate, type WorkEstimate } from '../../domain/workEstimate';
import {
  readWorkflows, subscribeWorkflows, workflowSteps,
  type WorkflowLog, type WorkflowStepLog, type WorkflowStepStatus,
} from '../../domain/workflowLog';
import './workflow-logs.css';

const labels = {
  analysis: '聊天分析',
  prompt: '生成提示词',
  image: '生成参考图',
  layout: '重建可编辑版式',
};

const statuses: Record<WorkflowStepStatus, string> = {
  pending: '等待',
  running: '进行中',
  done: '完成',
  failed: '失败',
  skipped: '跳过',
};

const jobStatuses: Record<JournalJob['status'], WorkflowStepStatus> = {
  uploading: 'running',
  queued: 'pending',
  running: 'running',
  awaiting_selection: 'pending',
  completed: 'done',
  partial: 'failed',
  failed: 'failed',
  cancelled: 'skipped',
};

const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
});

function overallStatus(run: WorkflowLog): WorkflowStepStatus {
  const steps = workflowSteps.map(step => run.steps[step].status);
  if (steps.includes('failed')) return 'failed';
  if (steps.includes('running')) return 'running';
  if (steps.includes('pending')) return 'pending';
  return steps.includes('done') ? 'done' : 'skipped';
}

function elapsed(step: WorkflowStepLog) {
  if (!step.startedAt || !step.finishedAt) return '';
  const seconds = Math.max(0, step.finishedAt - step.startedAt) / 1000;
  return seconds < 10 ? seconds.toFixed(1) + ' 秒' : Math.round(seconds) + ' 秒';
}

function workflowWithJob(job: JournalJob, run?: WorkflowLog): WorkflowLog {
  const status = jobStatuses[job.status];
  const previous = run?.steps.analysis;
  const updated = Date.parse(job.updatedAt ?? '');
  const analysis: WorkflowStepLog = {
    status,
    summary: status === 'done' && previous?.status === 'done' ? previous.summary : journalJobLabel(job),
    details: job.error ?? undefined,
    startedAt: previous?.startedAt,
    finishedAt: Number.isFinite(updated) && ['done', 'failed', 'skipped'].includes(status) ? updated : undefined,
  };
  if (run) {
    const steps = { ...run.steps, analysis };
    if (job.status === 'cancelled') {
      for (const step of workflowSteps.slice(1)) {
        if (steps[step].status === 'pending') steps[step] = { status: 'skipped', summary: '文字任务已取消。' };
      }
    } else if (job.status === 'completed' && steps.prompt.status === 'pending') {
      steps.prompt = { status: 'pending', summary: '应用文字初稿后开始生成版式。' };
    }
    return { ...run, steps };
  }
  const visual: WorkflowStepLog = { status: 'skipped' };
  const created = Date.parse(job.createdAt ?? '');
  return {
    id: job.id, contactId: job.contact.id, range: job.range, bookTitle: job.contact.name + ' · 回忆册',
    createdAt: Number.isFinite(created) ? created : 0,
    steps: { analysis, prompt: visual, image: visual, layout: visual },
  };
}

function combineWorkflows(localRuns: WorkflowLog[], jobs: JournalJob[]) {
  const byId = new Map(localRuns.map(run => [run.id, run]));
  const byJob = new Map(localRuns.filter(run => run.jobId).map(run => [run.jobId, run]));
  const runs = jobs.map(job => {
    const linked = byJob.get(job.id) ?? byId.get(readJournalJobOptions(job.id)?.workflow ?? '');
    if (linked) byId.delete(linked.id);
    return workflowWithJob(job, linked);
  });
  return [...runs, ...byId.values()].sort((a, b) => b.createdAt - a.createdAt);
}

function Forecast({value, label='开始前预估', elapsedMs, startedAt, running=false, done, total}: {
  value?:WorkEstimate;label?:string;elapsedMs?:number;startedAt?:number;running?:boolean;done?:number;total?:number
}) {
  if(!value || !Number.isFinite(value.seconds) || !Number.isFinite(value.inputTokens) || !Number.isFinite(value.outputTokens))return null
  const elapsed = Math.max(0, Math.round((running && startedAt ? Date.now()-startedAt : elapsedMs??0)/1000))
  const remaining = running && total && done && done < total && elapsed>0
    ? Math.ceil(elapsed * (total-done) / done) : undefined
  return <div className="workflow-logs__forecast">
    <b>{label}</b><span>{formatWorkEstimate(value)}</span>
    <small>{value.requests>0 && <>约 {value.requests} 次文本请求 · </>}
      {value.calibrated?'已参考本机历史耗时':'按任务量估算'}
      {elapsed>0 && <> · {running?'已用时':'用时'} {formatDuration(elapsed)}</>}
      {!!remaining && <> · 按当前进度还需约 {formatDuration(remaining)}</>}
    </small>
  </div>
}

function VisualJobLog({ job }: { job: StoryVisualJob }) {
  const [details, setDetails] = useState<StoryVisualJob>();
  const [reference, setReference] = useState<{ sectionId: string; image: string }>();
  const [error, setError] = useState('');
  const jobStatus: WorkflowStepStatus = job.status === 'queued' ? 'pending' : job.status === 'running' ? 'running' :
    job.status === 'completed' ? 'done' : job.status === 'cancelled' ? 'skipped' : 'failed';
  const updated = details?.updatedAt === job.updatedAt;
  const prompts = new Map(details?.sections.map(section => [section.id, section.prompt]));
  async function loadDetails() {
    setError('');
    try {
      setDetails(await readStoryVisualJob(job.id, AbortSignal.timeout(20_000)));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '暂时无法读取配图详情。');
    }
  }
  async function loadReference(sectionId: string) {
    setError('');
    try {
      const result = await readVisualChapter(job.id, sectionId, AbortSignal.timeout(20_000));
      if (!isImageResponse(result.image)) throw new Error('参考图无法显示。');
      setReference({ sectionId, image: result.image });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '暂时无法读取参考图。');
    }
  }
  return <details className="workflow-logs__run">
    <summary>
      <span className="workflow-logs__run-title">
        <strong>{job.bookTitle || '回忆册'} · {job.recoveredFrom ? '已关联之前生成的 '+job.total+' 张插画' : job.completed+' 章有图 / '+job.total+' 章'}
          {!!job.skipped && ' · ' + job.skipped + ' 章纯文字'}{visualQueueSummary(job)}</strong>
        <time dateTime={job.createdAt}>{dateTime.format(new Date(job.createdAt))}</time>
      </span>
      <span className="workflow-logs__state" data-state={jobStatus}>{visualJobStateLabel[job.status]}</span>
    </summary>
    <Forecast value={readVisualEstimate(job.id)} label="配图预估" startedAt={Date.parse(job.createdAt)}
      running={job.status==='running'||job.status==='queued'} elapsedMs={Date.parse(job.updatedAt)-Date.parse(job.createdAt)}
      done={job.completed+job.failed+(job.skipped??0)} total={job.total}/>
    {!updated && job.sections.some(section => section.hasPrompt) &&
      <button className="button workflow-logs__action" type="button" onClick={() => void loadDetails()}>读取实际提示词</button>}
    {error && <p className="workflow-logs__range" role="alert">{error}</p>}
    <ol className="workflow-logs__steps">
      {job.sections.map(section => <li key={section.id} data-state={section.status}>
        <div className="workflow-logs__step-title">
          <strong>{section.title}</strong>
          <small>{section.status === 'completed' ? '插画已就绪' : section.status === 'skipped' ? '保留纯文字' : section.status === 'queued' ? '排队' :
            section.status === 'cancelled' ? job.recoveredFrom?'已关联原图':'已停止' : (section.step ? visualStepLabels[section.step] : '配图') + (section.status === 'failed' ? '失败' : '')}</small>
        </div>
        {section.summary && <p>{section.summary}</p>}
        {section.error && <p>{section.error}</p>}
        {prompts.get(section.id) && <details className="workflow-logs__details"><summary>查看实际提示词</summary>
          <pre>{prompts.get(section.id)}</pre>
        </details>}
        {section.status === 'completed' && (reference?.sectionId === section.id ?
          <div className="workflow-logs__details"><img src={reference.image} alt="生成的参考图" /></div> :
          <button type="button" className="button" onClick={() => void loadReference(section.id)}>查看生成参考图</button>)}
      </li>)}
    </ol>
  </details>;
}

export default function WorkflowLogs({ demo }: { demo: boolean }) {
  const research = useSyncExternalStore(subscribe, readLogs).filter(item => item.demo === demo);
  const portraits = useSyncExternalStore(watchPortraitJobs, portraitJobs).filter(item => item.demo === demo);
  const [localRuns, setLocalRuns] = useState(readWorkflows);
  const [jobs, setJobs] = useState<JournalJob[]>([]);
  const [visualJobs, setVisualJobs] = useState<StoryVisualJob[]>([]);
  const [connection, setConnection] = useState<'loading' | 'ready' | 'retry'>('loading');
  useEffect(() => subscribeWorkflows(setLocalRuns), []);
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const [text, visual] = await Promise.allSettled([
          listJournalJobs(undefined, controller.signal), listStoryVisualJobs(undefined, controller.signal),
        ]);
        controller.signal.throwIfAborted();
        if (visual.status === 'fulfilled' && Array.isArray(visual.value.jobs)) setVisualJobs(visual.value.jobs);
        if (text.status === 'rejected' || !Array.isArray(text.value.jobs)) throw new Error('Invalid journal job list');
        setJobs(text.value.jobs);
        setConnection('ready');
      } catch {
        if (!controller.signal.aborted) setConnection('retry');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), 2200);
      }
    }
    void refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  const runs = combineWorkflows(localRuns, jobs);
  const awaiting = new Set(jobs.filter(job => job.status === 'awaiting_selection').map(job => job.id));
  const total = runs.length + research.length + portraits.length + visualJobs.length;

  return <section id="workflow-log" className="panel preferences-card workflow-logs" aria-labelledby="workflow-log-heading">
    <header className="preferences-card-header">
      <div>
        <h2 id="workflow-log-heading">后台日志</h2>
        <p>自动更新人物画像、Skill 分析、回忆册写稿和配图进度。</p>
        <p>预估包含文本输入和输出，图片按张数另列。耗时受并发、排队和缓存影响，重试可能增加用量。实际计费以服务商账单为准。</p>
      </div>
      {!!total && <span className="preferences-state">{total} 次运行</span>}
    </header>
    {connection === 'retry' && <p className="workflow-logs__empty" role="status">暂时无法读取本地任务进度，正在自动重连。</p>}
    {!!portraits.length && <div className="workflow-logs__runs">
      <h3>人物画像</h3>
      {portraits.map((item,i) => <details key={item.key} className="workflow-logs__run" open={i===0}>
        <summary><span className="workflow-logs__run-title"><strong>整理人物画像 · {item.done} / {item.total} 批</strong>
          <time dateTime={item.time}>{dateTime.format(Date.parse(item.time))}</time></span>
          <span className="workflow-logs__state" data-state={item.status}>{item.status==='cancelled'?'已停止':statuses[item.status]}</span>
        </summary>
        <Forecast value={item.estimate} elapsedMs={item.elapsedMs} running={item.status==='running'} startedAt={Date.parse(item.time)}
          done={item.done} total={item.total}/>
        <ol className="workflow-logs__steps"><li><p>{item.detail}</p>
          <a className="button" href={'#portraits/'+encodeURIComponent(item.contactId)}>查看人物画像</a>
          {item.status==='running'&&<button className="button" onClick={()=>stopPortrait(item.key)}>停止分析</button>}
        </li></ol>
      </details>)}
    </div>}
    {!!research.length && <div className="workflow-logs__runs">
      <h3>Skill 分析</h3>
      {research.map((item,i) => <details key={item.id} className="workflow-logs__run" open={i===0}>
        <summary><span className="workflow-logs__run-title"><strong>{item.name}{item.demo?' · 演示':''}</strong>
          <time dateTime={item.time}>{dateTime.format(Date.parse(item.time))}</time></span>
          <span className="workflow-logs__state" data-state={item.status}>{item.status==='cancelled'?'已停止':item.status==='partial'?'仅有底稿':statuses[item.status]}</span>
        </summary>
        <Forecast value={item.estimate} elapsedMs={item.elapsedMs} running={item.status==='running'} startedAt={Date.parse(item.time)}/>
        <ol className="workflow-logs__steps">{item.history.map((line,j)=><li key={j}>{line}</li>)}
          {!!item.trace?.length&&<li><details className="workflow-logs__details">
            <summary>调查记录 · {item.trace.length} 项</summary>
            {item.trace.map((action,j)=><p key={j}>{action}</p>)}
          </details></li>}
          <li aria-live={item.status==='running'?'polite':'off'} data-state={item.status}>
            <div className="workflow-logs__step-title">
              <strong>{item.phase}</strong>
              {item.phase==='全文阅读'&&item.total>0&&<small>{item.done} / {item.total} 批</small>}
            </div>
            <p>{item.detail}</p>
          </li>
          {item.status==='running'&&<li><button className="button" onClick={()=>cancelRun(item.id)}>停止分析</button></li>}
          {item.report&&<li><a className="button" href={'#research/report/'+item.report}>{item.status==='partial'?'查看底稿与未完成原因':item.status==='done'?'阅读研究报告':'查看原记录'}</a></li>}
        </ol>
      </details>)}
    </div>}
    {!!visualJobs.length && <div className="workflow-logs__runs" aria-label="后台配图任务">
      <h3>后台配图任务</h3>
      {visualJobs.map(job => <VisualJobLog key={job.id} job={job} />)}
    </div>}
    {!total && connection !== 'retry' && <p className="workflow-logs__empty">{connection === 'loading' ?
      '正在读取本地任务进度…' : '生成回忆册后，这里会显示过程记录。'}</p>}
    <div className="workflow-logs__runs">
      {runs.map((run, index) => {
        const status = overallStatus(run);
        const choosing = awaiting.has(run.jobId ?? run.id);
        const options=readJournalJobOptions(run.jobId??run.id);
        return <details className="workflow-logs__run" key={run.id} open={index === 0}>
          <summary>
            <span className="workflow-logs__run-title">
              <strong>{run.bookTitle}{run.chapterTitle ? ' · ' + run.chapterTitle : ''}</strong>
              <time dateTime={new Date(run.createdAt).toISOString()}>{dateTime.format(run.createdAt)}</time>
            </span>
            <span className="workflow-logs__state" data-state={status}>{choosing ? '待选材' : statuses[status]}</span>
          </summary>
          {run.range && <p className="workflow-logs__range">{run.range.start} 至 {run.range.end}</p>}
          <Forecast label={options?.productionEstimate||choosing?'选材预估':'开始前预估'} value={options?.estimate??run.estimate}
            running={status==='running'&&!choosing&&!options?.productionEstimate} startedAt={options?.startedAt??run.createdAt}/>
          <Forecast label="成册预估（含所选配图）" value={options?.productionEstimate}
            running={status==='running'&&!choosing} startedAt={options?.confirmedAt}/>
          <ol className="workflow-logs__steps">
            {workflowSteps.map(step => {
              const entry = run.steps[step];
              const duration = elapsed(entry);
              return <li key={step} data-state={entry.status}>
                <div className="workflow-logs__step-title">
                  <strong>{labels[step]}</strong>
                  <span className="workflow-logs__state" data-state={entry.status}>{statuses[entry.status]}</span>
                  {duration && <small>{duration}</small>}
                </div>
                {entry.summary && <p>{entry.summary}</p>}
                {step === 'analysis' && choosing && <a className="button" href={'#journal/'+encodeURIComponent(run.contactId)}>选择要写的故事</a>}
                {entry.details && <details className="workflow-logs__details">
                  <summary>{step === 'prompt' ? '查看实际提示词' : '查看返回摘要'}</summary>
                  <pre>{entry.details}</pre>
                </details>}
                {step === 'image' && run.preview && <details className="workflow-logs__details">
                  <summary>查看生成参考图</summary>
                  <img src={run.preview} alt="生成的参考图缩略图" loading="lazy" />
                </details>}
              </li>;
            })}
          </ol>
        </details>;
      })}
    </div>
  </section>;
}
