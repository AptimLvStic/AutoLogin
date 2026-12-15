import type { LucideIcon } from 'lucide-react'

export interface InsightsMetric {
  id: string
  icon: LucideIcon
  value: number
  label: string
  hint: string
}

/** 本库概览与明细筛选使用同一份数据，避免汇总数字与操作脱节。 */
export function InsightsOverview({
  title, totalLabel, total, metrics, selected, onToggle
}: {
  title: string
  totalLabel: string
  total: number
  metrics: InsightsMetric[]
  selected: string[]
  onToggle: (id: string) => void
}): React.JSX.Element {
  return (
    <section className="insights-overview" aria-label={title}>
      <div className="insights-overview__intro">
        <span>{title}</span>
        <strong>{total}</strong>
        <small>{totalLabel}</small>
      </div>
      <div className="insights-overview__metrics">
        {metrics.map(({ id, icon: Icon, label, hint, value }) => (
          <button
            key={id}
            type="button"
            className={`insights-overview__metric${selected.includes(id) ? ' is-selected' : ''}`}
            aria-pressed={selected.includes(id)}
            onClick={() => onToggle(id)}
          >
            <span className="insights-overview__metric-label"><Icon size={16} aria-hidden="true" />{label}</span>
            <strong>{value}</strong>
            <small>{hint}</small>
          </button>
        ))}
      </div>
    </section>
  )
}
