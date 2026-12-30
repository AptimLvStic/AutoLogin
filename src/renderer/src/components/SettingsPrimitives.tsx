import { useI18n } from '../i18n'
import { InfoTip } from './InfoTip'
import { LoadingSpinner } from './LoadingSpinner'

type SettingSavePhase = 'saving' | 'saved' | 'error'

export function SettingSaveHint({
  state
}: {
  state?: { phase: SettingSavePhase; message?: string }
}): React.JSX.Element | null {
  const { tr } = useI18n()
  if (!state) return null
  const text =
    state.phase === 'saving'
      ? tr('保存中…', 'Saving…', '儲存中…')
      : state.phase === 'saved'
        ? tr('已保存', 'Saved', '已儲存')
        : tr('保存失败', 'Save failed', '儲存失敗')
  return (
    <span
      className={`setting-save-state is-${state.phase}`}
      role="status"
      aria-live="polite"
      title={state.message || text}
      aria-busy={state.phase === 'saving'}
    >
      {state.phase === 'saving' ? (
        <LoadingSpinner size={12} />
      ) : (
        <i aria-hidden="true" />
      )}
      {text}
    </span>
  )
}

export function SettingsDomainCard({
  title,
  tip,
  description,
  searchId,
  children
}: {
  title?: string
  tip?: string
  description?: string
  searchId?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <section className="settings-card settings-card--domain" data-settings-target={searchId}>
      {title && <SettingsCardHeading title={title} tip={tip} description={description} />}
      <div className="settings-domain__rows">{children}</div>
    </section>
  )
}

export function SettingsRow({
  label,
  description,
  hint,
  dimmed,
  searchId,
  children
}: {
  label: string
  description?: string
  hint?: string
  dimmed?: boolean
  searchId?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div data-settings-target={searchId} className={`settings-row${dimmed ? ' settings-row--disabled' : ''}`}>
      <div className="settings-row__summary">
        <div className="settings-row__label">
          <strong>{label}</strong>
          {hint && <InfoTip setting={label} bubbleClassName="settings-row-tip">{hint}</InfoTip>}
        </div>
        {description && <p className="settings-row__description">{description}</p>}
      </div>
      <div className="settings-row__control">{children}</div>
    </div>
  )
}

export function SettingsCardHeading({
  title,
  description,
  tip,
  action
}: {
  title: string
  description?: string
  tip?: React.ReactNode
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="settings-card__heading">
      <div>
        <h3>
          {title}
          {tip && <InfoTip setting={title}>{tip}</InfoTip>}
        </h3>
        {description ? <p>{description}</p> : null}
      </div>
      {action}
    </div>
  )
}
