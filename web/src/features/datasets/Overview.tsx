import { ArrowRight, ChevronRight, LockKeyhole } from 'lucide-react'
import { Link } from 'react-router-dom'
import { Failure, Loading } from '@/components/layout/Feedback'
import { buttonVariants } from '@/components/ui/button-variants'
import { useProject } from '@/features/projects/useProject'
import { projectPath } from '@/features/projects/access'
import { useStatistics } from '@/features/statistics/queries'
import { formatCount, completionPercent, percent } from '@/features/statistics/model'
import { LabelDistribution } from '@/features/statistics/LabelDistribution'
import { DatasetScope } from './DatasetScope'

function Summary({ datasetId }: { datasetId: string }) {
  const project = useProject()
  const query = useStatistics(datasetId)
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  const stats = query.data
  const queue = projectPath(project.id, 'review') + '?dataset=' + datasetId
  const stages = ['completed', 'draft', 'pending'] as const
  const complete = completionPercent(stats.completed, stats.total)

  return (
    <>
      <section className="progress-report">
        <div className="section-heading">
          <h2>Review progress</h2>
          <Link className={buttonVariants()} to={queue}>View samples <ArrowRight /></Link>
        </div>
        <div className="progress-body">
          <div className="completion">
            <svg viewBox="0 0 120 120" aria-hidden="true">
              <circle cx="60" cy="60" r="55" />
              {stats.total > 0 && <>
                <circle cx="60" cy="60" r="55" stroke="var(--pending)" />
                <circle cx="60" cy="60" r="55" stroke="var(--draft)" pathLength={stats.total}
                  strokeDasharray={stats.completed + stats.draft + ' ' + stats.total} />
                <circle cx="60" cy="60" r="55" stroke="var(--complete)" pathLength={stats.total}
                  strokeDasharray={stats.completed + ' ' + stats.total} />
              </>}
            </svg>
            <strong>{complete}<span>%</span></strong>
            <span>Complete</span>
          </div>
          <div className="stages">
            <h3>{formatCount(stats.total)} {stats.total === 1 ? 'sample' : 'samples'}</h3>
            {stages.map(status => (
              <Link key={status} to={queue + '&status=' + status}>
                <span className={'status capitalize ' + status}>{status}</span>
                <strong>{formatCount(stats[status])}</strong>
                <span>{status === 'completed' ? complete : percent(stats[status], stats.total)}%</span>
                <ChevronRight size={16} />
              </Link>
            ))}
            <p><LockKeyhole size={16} />{formatCount(stats.approved)} locked by an admin</p>
          </div>
        </div>
      </section>
      <LabelDistribution labels={stats.labels} limit={6} />
    </>
  )
}

export function Overview() {
  return <DatasetScope title="Overview">{id => <Summary datasetId={id} />}</DatasetScope>
}
