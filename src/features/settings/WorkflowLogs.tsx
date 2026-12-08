import { useEffect, useState } from 'react';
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

export default function WorkflowLogs() {
  const [runs, setRuns] = useState(readWorkflows);
  useEffect(() => subscribeWorkflows(setRuns), []);

  return <section id="workflow-log" className="panel preferences-card workflow-logs" aria-labelledby="workflow-log-heading">
    <header className="preferences-card-header">
      <div>
        <h2 id="workflow-log-heading">后台日志</h2>
        <p>查看回忆册工作流每一步的结果与用时。日志保存在当前浏览器。</p>
      </div>
      {!!runs.length && <span className="preferences-state">{runs.length} 次运行</span>}
    </header>
    {!runs.length && <p className="workflow-logs__empty">运行一次回忆册视觉工作流后，这里会显示过程记录。</p>}
    <div className="workflow-logs__runs">
      {runs.map((run, index) => {
        const status = overallStatus(run);
        return <details className="workflow-logs__run" key={run.id} open={index === 0}>
          <summary>
            <span className="workflow-logs__run-title">
              <strong>{run.bookTitle}{run.chapterTitle ? ' · ' + run.chapterTitle : ''}</strong>
              <time dateTime={new Date(run.createdAt).toISOString()}>{dateTime.format(run.createdAt)}</time>
            </span>
            <span className="workflow-logs__state" data-state={status}>{statuses[status]}</span>
          </summary>
          {run.range && <p className="workflow-logs__range">{run.range.start} 至 {run.range.end}</p>}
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
