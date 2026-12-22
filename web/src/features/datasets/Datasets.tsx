import { ArrowUpRight, Database } from 'lucide-react'
import { PageHeading } from '@/components/layout/PageHeading'
import { buttonVariants } from '@/components/ui/button-variants'
import { Link } from 'react-router-dom'
import { Empty, Loading, Failure } from '@/components/layout/Feedback'
import { useProject } from '@/features/projects/useProject'
import { isAdmin, projectPath } from '@/features/projects/access'
import { useDatasets } from './queries'

export function Datasets() {
  const project = useProject()
  const query = useDatasets(project.id)
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  return (
    <>
      <PageHeading title="Datasets">
        {isAdmin(project.role) && <Link className={buttonVariants()} to={projectPath(project.id, 'imports')}>Import JSON</Link>}
      </PageHeading>
      <p>{query.data.length} ready</p>
      {query.data.length ? <div className="panel divide-y">
        {query.data.map(d => (
          <Link className="list-row hover:bg-muted" key={d.id} to={projectPath(project.id) + '?dataset=' + d.id}>
            <Database size={18} className="text-foreground shrink-0" />
            <strong className="truncate">{d.name}</strong>
            <time className="ml-auto text-muted-foreground text-sm">{new Date(d.ready_at!).toLocaleDateString()}</time>
            <ArrowUpRight size={18} />
          </Link>
        ))}
      </div> : <Empty title="No datasets ready">Completed imports will appear here.</Empty>}
    </>
  )
}
