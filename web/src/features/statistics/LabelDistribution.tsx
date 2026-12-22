import { formatCount, percent, type DatasetStats } from './model'

export function LabelDistribution({ labels, limit }: { labels: DatasetStats['labels']; limit?: number }) {
  const sorted = Object.entries(labels).sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
  const total = sorted.reduce((sum, [, n]) => sum + n, 0)
  return (
    <section className="distribution">
      <div className="section-heading">
        <h2>{limit ? 'Top labels' : 'Label distribution'}</h2>
        {sorted.length > 0 && <p>
          {formatCount(total)} {total === 1 ? 'annotation' : 'annotations'} across {formatCount(sorted.length)} {sorted.length === 1 ? 'label' : 'labels'}
        </p>}
      </div>
      {sorted.length === 0 && <p>No annotations yet.</p>}
      {sorted.slice(0, limit).map(([label, n]) => (
        <div key={label} className="label-row">
          <span className="label-name">{label}</span>
          <div className="bar" aria-hidden="true"><div style={{ width: percent(n, sorted[0][1]) + '%' }} /></div>
          <strong>{formatCount(n)}</strong>
        </div>
      ))}
    </section>
  )
}
