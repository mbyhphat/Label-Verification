import { Failure, Loading } from '@/components/layout/Feedback'
import { PageHeading } from '@/components/layout/PageHeading'
import { useProject } from './useProject'
import { useProjectLabels } from './queries'

export function Settings() {
  const project = useProject()
  const labels = useProjectLabels(project.id)
  return (
    <>
      <PageHeading title="Project settings" />
      <section className="panel padded">
        <h2 className="break-words">{project.name}</h2>
        <p className="break-all">Project ID <code>{project.id}</code></p>
        <p>Your role <strong className="capitalize text-foreground">{project.role}</strong></p>
      </section>
      <section className="panel padded">
        <h2>Project labels</h2>
        {labels.isPending ? <Loading /> : labels.isError ? <Failure error={labels.error} retry={labels.refetch} />
          : labels.data.length ? <div className="flex flex-wrap gap-2">
            {labels.data.map(label => <code key={label} className="rounded bg-muted px-2 py-1 text-sm break-all">{label}</code>)}
          </div> : <p>No labels configured.</p>}
      </section>
    </>
  )
}
