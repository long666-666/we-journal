import WorkflowLogs from './WorkflowLogs'

/** Dedicated sidebar destination for task progress; settings no longer embeds these logs. */
export default function WorkflowLogsPage({ demo }: { demo: boolean }) {
  return <div className="workspace preferences-page logs-page">
    <WorkflowLogs demo={demo} />
  </div>
}
