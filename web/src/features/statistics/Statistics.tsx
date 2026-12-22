import { Failure, Loading } from '@/components/layout/Feedback'
import { DatasetScope } from '@/features/datasets/DatasetScope'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCount } from './model'
import { useStatistics } from './queries'
import { LabelDistribution } from './LabelDistribution'

function Report({ datasetId }: { datasetId: string }) {
  const query = useStatistics(datasetId)
  if (query.isPending) return <Loading />
  if (query.isError) return <Failure error={query.error} retry={query.refetch} />
  return (
    <>
      <section className="panel padded">
        <h2>Reviewer activity</h2>
        {query.data.reviewers.length ? <Table>
          <TableHeader><TableRow>
            <TableHead>Reviewer ID</TableHead><TableHead>Drafts</TableHead>
            <TableHead>Completed</TableHead><TableHead>Locked</TableHead>
          </TableRow></TableHeader>
          <TableBody>{query.data.reviewers.map(row => (
            <TableRow key={row.id}>
              <TableCell className="font-mono" title={row.id}>{row.id.slice(0, 8)}</TableCell>
              <TableCell>{formatCount(row.drafts)}</TableCell><TableCell>{formatCount(row.completed)}</TableCell><TableCell>{formatCount(row.approved)}</TableCell>
            </TableRow>
          ))}</TableBody>
        </Table> : <p>No reviews recorded yet.</p>}
      </section>
      <LabelDistribution labels={query.data.labels} />
    </>
  )
}

export function Statistics() {
  return <DatasetScope title="Statistics">{id => <Report datasetId={id} />}</DatasetScope>
}
