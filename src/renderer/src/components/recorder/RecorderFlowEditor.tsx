import { useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ClipboardPaste,
  GripVertical,
  KeyRound,
  ListChecks,  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  X
} from 'lucide-react'
import { LoadingSpinner } from '../LoadingSpinner'
import type {
  RecipeStep,
  SelectorTestResult,
  TrialPhase,
  TrialReport,
  TrialStepStatus
} from '@shared/types'
import { useI18n } from '../../i18n'
import { ThemedSelect } from '../ThemedSelect'
import './recorder-editor.css'
import {
  MANUAL_STEP_ACTIONS,
  MANUAL_STEP_CANDIDATE_SLOTS,
  changeManualStepType,
  createManualStep,
  manualStepActionLabel,
  manualStepCandidate,
  manualStepPolicy,
  manualStepSelector,
  manualStepsAreComplete,
  mergedSourceSteps,
  mergedStepCount,
  nextManualStepType,
  originalStepCount,
  removeManualStepCandidate,
  selectorPlaceholderForAction,
  setManualStepPolicy,
  undoMergedSteps,
  updateManualStepCandidate,
  updateManualStepSelector,
  type ManualStepAction
} from './stepModel'

export type RecorderFlowEditorProps = {
  steps: RecipeStep[]
  onChange: (steps: RecipeStep[], invalidatedStepId?: string) => void
  selectorTests: Record<string, SelectorTestResult>
  selectorTesting: string | null
  onTest: (step: RecipeStep) => void
  disabled?: boolean
  busy?: boolean
  emptyText?: string
  addLabel?: string
  footerText?: string
  /** 顶部工具条：录制入口（父级提供时才可点）。 */
  recording?: boolean
  onRecord?: () => void
  onStop?: () => void
  /** 顶部工具条：试跑入口，UI 只负责触发，引擎由调用方接入。 */
  onTrialRun?: (options?: { openTarget?: boolean }) => void
  /** 试跑暂停在人工环节时继续。 */
  onTrialContinue?: () => void
  /** 关闭试跑报告面板。 */
  onTrialClose?: () => void
  /** 最近一次试跑的进度；为空表示还没有试跑。 */
  trialReport?: TrialReport | null
  trialRunning?: boolean
  /** 流程首次录制时间，用于详情里的来源提示。 */
  recordedAt?: string
  /** 底部：从录制重新生成。 */
  onRegenerate?: () => void
}

const STABILITY_TONE: Record<string, string> = {
  high: 'rec-badge--high',
  mid: 'rec-badge--mid',
  low: 'rec-badge--low',
  system: 'rec-badge--system'
}

export function RecorderFlowEditor({
  steps,
  onChange,
  selectorTests,
  selectorTesting,
  onTest,
  disabled = false,
  busy = false,
  emptyText,
  addLabel,
  footerText,
  recording = false,
  onRecord,
  onStop,
  onTrialRun,
  onTrialContinue,
  onTrialClose,
  trialReport = null,
  trialRunning = false,
  recordedAt,
  onRegenerate
}: RecorderFlowEditorProps): React.JSX.Element {
  const { tr } = useI18n()
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [draggedStepId, setDraggedStepId] = useState<string | null>(null)
  const [showOriginal, setShowOriginal] = useState(false)
  const [candidateRowCounts, setCandidateRowCounts] = useState<Record<string, number>>({})

  const activeStep = steps.find((step) => step.id === selectedId) ?? steps[0] ?? null
  const activeIndex = activeStep
    ? steps.findIndex((step) => step.id === activeStep.id)
    : -1
  const activeResult = activeStep ? selectorTests[activeStep.id] : undefined
  const complete = manualStepsAreComplete(steps)
  const trialStepProgress = trialReport?.steps ?? []
  const trialDone = trialStepProgress.filter((step) => step.status === 'success').length
  const trialPhase = trialReport?.phase ?? (trialRunning ? 'running' : null)

  function updateStep(
    stepId: string,
    updater: (step: RecipeStep) => RecipeStep
  ): void {
    onChange(
      steps.map((step) => (step.id === stepId ? updater(step) : step)),
      stepId
    )
  }

  function moveStep(sourceId: string, targetId: string): void {
    if (sourceId === targetId) return
    const sourceIndex = steps.findIndex((step) => step.id === sourceId)
    const targetIndex = steps.findIndex((step) => step.id === targetId)
    if (sourceIndex < 0 || targetIndex < 0) return
    const next = [...steps]
    const [moved] = next.splice(sourceIndex, 1)
    if (!moved) return
    next.splice(targetIndex, 0, moved)
    onChange(next)
  }

  function shiftStep(stepId: string, delta: number): void {
    const index = steps.findIndex((step) => step.id === stepId)
    const target = index + delta
    if (index < 0 || target < 0 || target >= steps.length) return
    const next = [...steps]
    const [moved] = next.splice(index, 1)
    if (!moved) return
    next.splice(target, 0, moved)
    onChange(next)
  }

  function removeStep(stepId: string): void {
    const index = steps.findIndex((step) => step.id === stepId)
    const remaining = steps.filter((step) => step.id !== stepId)
    const fallback = remaining[Math.min(index, remaining.length - 1)]
    onChange(remaining, stepId)
    if (stepId === activeStep?.id) setSelectedId(fallback?.id ?? null)
  }

  function stabilityFor(
    step: RecipeStep,
    result: SelectorTestResult | undefined
  ): { tone: string; label: string; title: string } {
    if (step.type === 'acceptCertWarning') {
      return {
        tone: 'system',
        label: tr('系统', 'System', '系統'),
        title: tr('系统步骤，不依赖选择器', 'System step, no selector', '系統步驟，不依賴選擇器')
      }
    }
    if (result) {
      return result.found
        ? {
            tone: 'high',
            label: tr('稳定 高', 'Stable high', '穩定 高'),
            title: tr(
              '上次测试匹配到元素',
              'Last test matched an element',
              '上次測試找到元素'
            )
          }
        : {
            tone: 'low',
            label: tr('稳定 低', 'Stable low', '穩定 低'),
            title: tr(
              '上次测试没有匹配到元素',
              'Last test matched nothing',
              '上次測試沒有找到元素'
            )
          }
    }
    if (!manualStepSelector(step).trim()) {
      return {
        tone: 'low',
        label: tr('缺选择器', 'No selector', '缺少選擇器'),
        title: tr('还没有填写选择器', 'No selector yet', '還沒有填寫選擇器')
      }
    }
    return {
      tone: 'mid',
      label: tr('未测试', 'Untested', '未測試'),
      title: tr('还没有测试过这个步骤', 'This step has not been tested', '還沒有測試過這個步驟')
    }
  }

  function targetLabel(step: RecipeStep): string {
    if (step.type === 'acceptCertWarning') {
      return tr('证书拦截页', 'Certificate warning', '憑證攔截頁')
    }
    const selector = manualStepSelector(step).trim()
    return selector
      ? selector
      : tr('未设置选择器', 'No selector', '未設定選擇器')
  }

  function trialPhaseLabel(): string {
    if (trialRunning) return tr('试跑中…', 'Testing…', '試跑中…')
    switch (trialReport?.phase) {
      case 'precheck':
        return tr('等待确认', 'Waiting', '等待確認')
      case 'paused':
        return tr('已暂停', 'Paused', '已暫停')
      case 'finished':
        return trialReport.ok
          ? tr('试跑通过', 'Test passed', '試跑通過')
          : tr('试跑失败', 'Test failed', '試跑失敗')
      default:
        return tr('待试跑', 'Ready to test', '待試跑')
    }
  }

  function trialPhaseTone(): string {
    if (trialRunning) return 'rec-badge--mid'
    if (trialReport?.phase === 'paused') return 'rec-badge--low'
    if (trialReport?.phase === 'finished') {
      return trialReport.ok ? 'rec-badge--high' : 'rec-badge--low'
    }
    return 'rec-badge--system'
  }

  function trialStepLabelFor(status: TrialStepStatus): string {
    switch (status) {
      case 'running':
        return tr('执行中', 'Running', '執行中')
      case 'success':
        return tr('已通过', 'Passed', '已通過')
      case 'failed':
        return tr('失败', 'Failed', '失敗')
      case 'manual':
        return tr('需人工', 'Manual', '需人工')
      case 'skipped':
        return tr('跳过', 'Skipped', '略過')
      default:
        return tr('待执行', 'Pending', '待執行')
    }
  }

  const fallbackCount = steps.reduce((count, step) => {
    if (step.type === 'acceptCertWarning') return count
    const slots = [1, 2, 3].filter((slot) =>
      manualStepCandidate(step, slot).trim()
    )
    return count + slots.length
  }, 0)
  const mergedSteps = mergedStepCount(steps)
  const mergedSources = steps.flatMap((step) => mergedSourceSteps(step))
  const originalCount = originalStepCount(steps)
  const activeMergedCount = activeStep ? mergedSourceSteps(activeStep).length : 0
  const recordedLabel = recordedAt
    ? new Date(recordedAt).toLocaleString()
    : null
  const passwordStep =
    activeStep?.type === 'fillPassword' ||
    (activeStep?.type === 'paste' && activeStep.source === 'password')

  const altSlots = Array.from(
    { length: MANUAL_STEP_CANDIDATE_SLOTS - 1 },
    (_, index) => index + 1
  )
  const filledAltSlots = activeStep
    ? altSlots.filter((slot) => manualStepCandidate(activeStep, slot).trim())
    : []
  const requestedCandidateRows = activeStep
    ? Math.min(altSlots.length, candidateRowCounts[activeStep.id] ?? 0)
    : 0
  const visibleAltRowCount = Math.min(
    altSlots.length,
    Math.max(filledAltSlots.length, requestedCandidateRows)
  )
  const filledAltSlotSet = new Set(filledAltSlots)
  const draftAltSlots = altSlots
    .filter((slot) => !filledAltSlotSet.has(slot))
    .slice(0, Math.max(0, visibleAltRowCount - filledAltSlots.length))
  const draftAltSlotSet = new Set(draftAltSlots)
  const visibleAltSlots = altSlots.filter(
    (slot) => filledAltSlotSet.has(slot) || draftAltSlotSet.has(slot)
  )

  function setCandidateRowCount(stepId: string, count: number): void {
    const next = Math.max(0, Math.min(altSlots.length, count))
    setCandidateRowCounts((current) =>
      current[stepId] === next ? current : { ...current, [stepId]: next }
    )
  }

  function addCandidateRow(): void {
    if (!activeStep || disabled || visibleAltRowCount >= altSlots.length) return
    setCandidateRowCount(activeStep.id, visibleAltRowCount + 1)
  }

  function removeCandidateRow(slot: number): void {
    if (!activeStep || disabled) return
    updateStep(activeStep.id, (current) =>
      removeManualStepCandidate(current, slot)
    )
    setCandidateRowCount(activeStep.id, Math.max(0, visibleAltRowCount - 1))
  }

  return (
    <section className="rec-editor" aria-label={tr('录制流程编辑器', 'Recording flow editor', '錄製流程編輯器')}>
      <div className="rec-editor__toolbar" role="toolbar" aria-label={tr('录制工具条', 'Recording toolbar', '錄製工具列')}>
        <div className="rec-toolbar__actions">
          <button
            type="button"
            className="button button--ghost button--small rec-toolbar__button"
            onClick={() => onRecord?.()}
            disabled={disabled || recording || !onRecord}
            title={tr('开始录制', 'Start recording', '開始錄製')}
          >
            <Play size={13} />
            {tr('录制', 'Record', '錄製')}
          </button>
          <button
            type="button"
            className="button button--ghost button--small rec-toolbar__button"
            onClick={() => onStop?.()}
            disabled={disabled || !recording || !onStop}
            title={tr('停止录制', 'Stop recording', '停止錄製')}
          >
            <Square size={12} fill="currentColor" />
            {tr('停止', 'Stop', '停止')}
          </button>
          <span className="rec-toolbar__divider" aria-hidden="true" />
          <button
            type="button"
            className="button button--small button--primary rec-toolbar__button rec-toolbar__button--trial"
            onClick={() => onTrialRun?.()}
            disabled={disabled || trialRunning || steps.length === 0 || !onTrialRun}
            title={tr('试跑整条流程', 'Test run the flow', '試跑整條流程')}
          >
            {trialRunning ? (
              <LoadingSpinner size={13} />
            ) : (
              <Play size={13} />
            )}
            {trialRunning ? tr('试跑中…', 'Testing…', '試跑中…') : tr('试跑', 'Test run', '試跑')}
          </button>
        </div>
        <div className="rec-toolbar__meta">
          <span className="rec-toolbar__count">
            {tr(
              steps.length + ' 步',
              steps.length + (steps.length === 1 ? ' step' : ' steps'),
              steps.length + ' 步'
            )}
          </span>
          <span
            className={
              'rec-badge ' +
              (complete ? 'rec-badge--high' : 'rec-badge--low')
            }
          >
            {complete
              ? tr('可保存', 'Ready', '可儲存')
              : tr('待补全', 'Incomplete', '待補全')}
          </span>
        </div>
      </div>

      {trialPhase && (
        <div className={`rec-trial rec-trial--${trialReport?.phase ?? 'running'}`}>
          <div className="rec-trial__head">
            <span className={'rec-badge ' + trialPhaseTone()}>
              {trialRunning && <LoadingSpinner size={12} />}
              {trialPhaseLabel()}
            </span>
            <span className="rec-trial__progress">
              {tr(
                '已通过 ' + trialDone + '/' + trialStepProgress.length + ' 步',
                trialDone + '/' + trialStepProgress.length + ' steps passed',
                '已通過 ' + trialDone + '/' + trialStepProgress.length + ' 步'
              )}
            </span>
            {trialReport?.currentUrl && (
              <span className="rec-trial__url" title={trialReport.currentUrl}>
                {trialReport.currentUrl}
              </span>
            )}
            {onTrialClose && (
              <button
                type="button"
                className="icon-button icon-button--small rec-trial__close"
                onClick={() => onTrialClose()}
                aria-label={tr('关闭试跑结果', 'Close test result', '關閉試跑結果')}
                title={tr('关闭试跑结果', 'Close test result', '關閉試跑結果')}
              >
                <Trash2 size={13} />
              </button>
            )}
          </div>

          {trialReport?.blockedReason && (
            <div className="rec-note rec-note--info">
              <ShieldCheck size={15} />
              <span>{trialReport.blockedReason}</span>
            </div>
          )}
          {trialReport?.failureReason && (
            <div className="rec-note rec-note--error">
              <ListChecks size={15} />
              <span>
                {trialReport.failedIndex !== undefined
                  ? tr(
                      '第 ' + (trialReport.failedIndex + 1) + ' 步：' + trialReport.failureReason,
                      'Step ' + (trialReport.failedIndex + 1) + ': ' + trialReport.failureReason,
                      '第 ' + (trialReport.failedIndex + 1) + ' 步：' + trialReport.failureReason
                    )
                  : trialReport.failureReason}
              </span>
            </div>
          )}
          {trialReport?.successCheck && (
            <div
              className={
                'rec-note ' +
                (trialReport.successCheck.matched
                  ? 'rec-note--success'
                  : 'rec-note--error')
              }
            >
              <ShieldCheck size={15} />
              <span>
                {trialReport.successCheck.matched
                  ? tr(
                      '成功校验已通过：地址符合预期',
                      'Success check passed: URL matches',
                      '成功校驗已通過：位址符合預期'
                    )
                  : tr(
                      '成功校验未通过：当前地址 ' + trialReport.successCheck.currentUrl,
                      'Success check failed: current URL is ' + trialReport.successCheck.currentUrl,
                      '成功校驗未通過：目前位址 ' + trialReport.successCheck.currentUrl
                    )}
              </span>
            </div>
          )}

          {trialReport?.steps.length ? (
            <ol className="rec-trial__steps">
              {trialReport.steps.map((step) => (
                <li key={step.index} className={'rec-trial__step is-' + step.status}>
                  <span className="rec-trial__dot" aria-hidden="true" />
                  <span className="rec-trial__index">
                    {String(step.index + 1).padStart(2, '0')}
                  </span>
                  <span className="rec-trial__label">{step.label}</span>
                  <span className="rec-trial__status">
                    {trialStepLabelFor(step.status)}
                  </span>
                  {step.detail && (
                    <span className="rec-trial__detail" title={step.detail}>
                      {step.detail}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          ) : null}

          {trialReport?.log.length ? (
            <ol className="rec-trial__log" aria-label={tr('试跑日志', 'Test log', '試跑日誌')}>
              {trialReport.log.slice(-60).map((entry, index) => (
                <li key={index}>{entry}</li>
              ))}
            </ol>
          ) : null}

          <div className="rec-trial__actions">
            {trialReport?.openTargetNeeded && onTrialRun && !trialRunning && (
              <button
                type="button"
                className="button button--primary button--small"
                onClick={() => onTrialRun({ openTarget: true })}
              >
                {tr('打开目标页并试跑', 'Open target page and test', '開啟目標頁並試跑')}
              </button>
            )}
            {trialReport?.phase === 'paused' && onTrialContinue && (
              <button
                type="button"
                className="button button--primary button--small"
                onClick={() => onTrialContinue()}
                disabled={trialRunning}
              >
                {trialRunning ? (
                  <LoadingSpinner size={13} />
                ) : (
                  <Play size={13} />
                )}
                {tr('继续试跑', 'Continue test', '繼續試跑')}
              </button>
            )}
            {trialReport?.phase === 'paused' && (
              <span className="rec-trial__hint">
                {tr(
                  '完成验证码或人工确认后，点“继续试跑”。',
                  'Finish the challenge or manual step, then continue.',
                  '完成驗證碼或人工確認後，點「繼續試跑」。'
                )}
              </span>
            )}
          </div>
        </div>
      )}

      <div className="rec-editor__body">
        <div className="rec-editor__list" aria-label={tr('步骤列表', 'Step list', '步驟清單')}>
          {mergedSteps > 0 && (
            <div className="rec-merge-banner rec-merge-banner--active">
              <ListChecks size={14} />
              <span className="rec-merge-banner__text">
                {tr(
                  '智能合并：已把 ' + mergedSources.length + ' 个重复动作合并进流程，原始记录已保留',
                  'Smart merge: ' + mergedSources.length + ' duplicate actions merged, originals kept',
                  '智慧合併：已把 ' + mergedSources.length + ' 個重複動作併入流程，原始記錄已保留'
                )}
              </span>
              <span className="rec-merge-banner__actions">
                <button
                  type="button"
                  className="rec-merge-banner__action"
                  aria-expanded={showOriginal}
                  onClick={() => setShowOriginal((value) => !value)}
                >
                  {showOriginal
                    ? tr('收起原始 ' + originalCount + ' 步', 'Hide original ' + originalCount + ' steps', '收起原始 ' + originalCount + ' 步')
                    : tr('查看原始 ' + originalCount + ' 步', 'View original ' + originalCount + ' steps', '查看原始 ' + originalCount + ' 步')}
                </button>
                <button
                  type="button"
                  className="rec-merge-banner__action"
                  onClick={() => {
                    onChange(undoMergedSteps(steps))
                    setShowOriginal(false)
                  }}
                >
                  <RotateCcw size={11} />
                  {tr('撤销合并', 'Undo merge', '撤銷合併')}
                </button>
              </span>
            </div>
          )}
          {mergedSteps > 0 && showOriginal && (
            <div className="rec-merge-originals">
              <p className="rec-merge-originals__hint">
                {tr(
                  '合并前的原始动作（按录制顺序）：',
                  'Original actions before merging (recording order):',
                  '合併前的原始動作（依錄製順序）：'
                )}
              </p>
              <ol className="rec-merge-originals__list">
                {mergedSources.map((step, index) => (
                  <li key={step.id} className="rec-merge-originals__item">
                    <span className="rec-merge-originals__index">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="rec-merge-originals__action">
                      {manualStepActionLabel(step.type, tr)}
                    </span>
                    <code className="rec-merge-originals__selector" title={targetLabel(step)}>
                      {targetLabel(step)}
                    </code>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {fallbackCount > 0 && (
            <div className="rec-merge-banner">
              <ListChecks size={14} />
              <span>
                {tr(
                  '智能合并：' + fallbackCount + ' 个备选定位已并入对应步骤',
                  'Smart merge: ' + fallbackCount + ' fallback locators merged',
                  '智能合併：' + fallbackCount + ' 個備用定位已併入對應步驟'
                )}
              </span>
            </div>
          )}
          {steps.length === 0 ? (
            <div className="rec-editor__empty">
              <ListChecks size={18} />
              <span>
                {emptyText ??
                  tr(
                    '还没有步骤。添加“输入用户名”和“输入密码”后，再按需添加点击或验证码步骤。',
                    'No steps yet. Add username and password actions, then optional click or challenge steps.',
                    '還沒有步驟。新增「輸入使用者名稱」和「輸入密碼」後，再按需要新增點擊或驗證碼步驟。'
                  )}
              </span>
            </div>
          ) : (
            <ol className="rec-list">
              {steps.map((step, index) => {
                const result = selectorTests[step.id]
                const stability = stabilityFor(step, result)
                const active = activeStep?.id === step.id
                return (
                  <li
                    key={step.id}
                    className={
                      'rec-step' +
                      (active ? ' is-active' : '') +
                      (draggedStepId === step.id ? ' is-dragging' : '')
                    }
                    onDragOver={(event) => {
                      if (!draggedStepId) return
                      event.preventDefault()
                      event.dataTransfer.dropEffect = 'move'
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      if (draggedStepId) moveStep(draggedStepId, step.id)
                      setDraggedStepId(null)
                    }}
                  >
                    <span
                      className="rec-step__handle"
                      draggable={!disabled}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', step.id)
                        setDraggedStepId(step.id)
                      }}
                      onDragEnd={() => setDraggedStepId(null)}
                      aria-hidden="true"
                      title={tr('拖拽排序', 'Drag to reorder', '拖曳排序')}
                    >
                      <GripVertical size={14} />
                    </span>
                    <button
                      type="button"
                      className="rec-step__main"
                      onClick={() => setSelectedId(step.id)}
                      aria-current={active ? 'true' : undefined}
                      data-autofocus={active ? true : undefined}
                      title={targetLabel(step)}
                    >
                      <span className="rec-step__index">{String(index + 1).padStart(2, '0')}</span>
                      <span className="rec-step__text">
                        <span className="rec-step__title">
                          {manualStepActionLabel(step.type, tr)}
                        </span>
                        <span className="rec-step__target">{targetLabel(step)}</span>
                      </span>
                      <span className={'rec-badge ' + STABILITY_TONE[stability.tone]} title={stability.title}>
                        {stability.label}
                      </span>
                    </button>
                    <span className="rec-step__actions">
                      <button
                        type="button"
                        className="icon-button icon-button--small"
                        onClick={() => shiftStep(step.id, -1)}
                        disabled={disabled || index === 0}
                        aria-label={tr('上移步骤', 'Move step up', '上移步驟')}
                        title={tr('上移', 'Move up', '上移')}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--small"
                        onClick={() => shiftStep(step.id, 1)}
                        disabled={disabled || index === steps.length - 1}
                        aria-label={tr('下移步骤', 'Move step down', '下移步驟')}
                        title={tr('下移', 'Move down', '下移')}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        className="icon-button icon-button--small rec-step__delete"
                        onClick={() => removeStep(step.id)}
                        disabled={disabled}
                        aria-label={tr('删除步骤', 'Delete step', '刪除步驟')}
                        title={tr('删除步骤', 'Delete step', '刪除步驟')}
                      >
                        <Trash2 size={13} />
                      </button>
                    </span>
                  </li>
                )
              })}
            </ol>
          )}
        </div>

        <div className="rec-editor__detail">
          {activeStep === null ? (
            <div className="rec-editor__empty">
              <SlidersHorizontal size={18} />
              <span>
                {tr(
                  '在左侧选择一个步骤，右侧会显示它的详细配置。',
                  'Select a step on the left to edit its details here.',
                  '在左側選擇一個步驟，右側會顯示它的詳細設定。'
                )}
              </span>
            </div>
          ) : (
            <div className="rec-detail">
              <header className="rec-detail__head">
                <div className="rec-detail__heading">
                  <span className="rec-detail__eyebrow">
                    {tr(
                      '第 ' + (activeIndex + 1) + ' 步',
                      'Step ' + (activeIndex + 1),
                      '第 ' + (activeIndex + 1) + ' 步'
                    )}
                  </span>
                  <strong className="rec-detail__title">
                    {manualStepActionLabel(activeStep.type, tr)}
                  </strong>
                  {activeMergedCount > 0 && (
                    <span className="rec-badge rec-badge--system">
                      {tr(
                        '合并 ' + activeMergedCount + ' 个动作',
                        activeMergedCount + ' actions merged',
                        '合併 ' + activeMergedCount + ' 個動作'
                      )}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="button button--ghost button--small"
                  onClick={() => onTest(activeStep)}
                  disabled={
                    disabled ||
                    selectorTesting !== null ||
                    activeStep.type === 'acceptCertWarning'
                  }
                  title={tr('测试这一步', 'Test this step', '測試這個步驟')}
                >
                  {selectorTesting === activeStep.id ? (
                    <LoadingSpinner size={13} />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  {tr('测试这一步', 'Test this step', '測試這個步驟')}
                </button>
              </header>

              <p className="rec-detail__meta">
                <span>
                  {tr(
                    '动作溯源：由录制流程生成',
                    'Origin: generated from the recording',
                    '動作溯源：由錄製流程產生'
                  )}
                </span>
                {recordedLabel && (
                  <span>
                    {tr('首次录制于 ', 'recorded ', '首次錄製於 ') + recordedLabel}
                  </span>
                )}
              </p>

              <div className="rec-form">
                <div className="rec-form__row">
                  <div className="rec-field">
                    <span className="rec-field__label">
                      {tr('动作类型', 'Action type', '動作類型')}
                    </span>
                    <ThemedSelect
                      className="filter-control rec-field__select"
                      ariaLabel={tr('动作类型', 'Action type', '動作類型')}
                      value={activeStep.type}
                      disabled={disabled}
                      options={MANUAL_STEP_ACTIONS.map((action) => ({
                        value: action,
                        label: manualStepActionLabel(action, tr)
                      }))}
                      onChange={(value) =>
                        updateStep(activeStep.id, (current) =>
                          changeManualStepType(current, value as ManualStepAction)
                        )
                      }
                    />
                  </div>

                  <div className="rec-field">
                    <span className="rec-field__label">
                      {tr('容错策略', 'Error handling', '容錯策略')}
                    </span>
                    <div
                      className="rec-policy"
                      role="radiogroup"
                      aria-label={tr('容错策略', 'Error handling', '容錯策略')}
                    >
                      {(['must', 'continue'] as const).map((policy) => {
                        const selected = manualStepPolicy(activeStep) === policy
                        return (
                          <button
                            key={policy}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            className={
                              'rec-policy__option' + (selected ? ' is-active' : '')
                            }
                            onClick={() =>
                              updateStep(activeStep.id, (current) =>
                                setManualStepPolicy(current, policy)
                              )
                            }
                            disabled={disabled}
                          >
                            {policy === 'must'
                              ? tr('必须成功', 'Must succeed', '必須成功')
                              : tr('失败也继续', 'Continue on failure', '失敗也繼續')}
                          </button>
                        )
                      })}
                    </div>
                    <small className="rec-policy__hint">
                      {manualStepPolicy(activeStep) === 'must'
                        ? tr(
                            '这一步失败时停止试跑并标红。',
                            'Stop the test when this step fails.',
                            '這一步失敗時停止試跑並標紅。'
                          )
                        : tr(
                            '这一步失败后仍继续执行后续步骤。',
                            'Keep running later steps after this failure.',
                            '這一步失敗後仍繼續執行後續步驟。'
                          )}
                    </small>
                  </div>
                </div>

                {activeStep.type === 'acceptCertWarning' ? (
                  <div className="rec-field">
                    <span className="rec-field__label">
                      {tr('选择器', 'Selector', '選擇器')}
                    </span>
                    <span className="rec-note rec-note--system">
                      <ShieldCheck size={15} />
                      {tr(
                        '仅在出现证书拦截页时执行，找不到自动跳过',
                        'Runs only when a certificate warning appears; otherwise it is skipped',
                        '僅在出現憑證攔截頁時執行，找不到會自動略過'
                      )}
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="rec-field">
                      <span className="rec-field__label">
                        {tr('主选择器', 'Primary selector', '主選擇器')}
                      </span>
                      <span className="input-shell">
                        <SlidersHorizontal size={15} />
                        <input
                          aria-label={tr('主选择器', 'Primary selector', '主選擇器')}
                          value={manualStepSelector(activeStep)}
                          disabled={disabled}
                          onChange={(event) =>
                            updateStep(activeStep.id, (current) =>
                              updateManualStepSelector(current, event.target.value)
                            )
                          }
                          placeholder={selectorPlaceholderForAction(activeStep.type)}
                          spellCheck={false}
                          autoComplete="off"
                        />
                      </span>
                    </div>

                    <div
                      className="rec-field rec-field--candidates"
                      role="group"
                      aria-label={tr('备选选择器', 'Fallback selectors', '備用選擇器')}
                    >
                      {visibleAltSlots.length === 0 ? (
                        <button
                          type="button"
                          className="rec-candidate__add"
                          onClick={addCandidateRow}
                          disabled={disabled}
                        >
                          <Plus size={15} />
                          {tr(
                            '添加备选选择器（0 / 3）',
                            'Add fallback selector (0 / 3)',
                            '新增備用選擇器（0 / 3）'
                          )}
                        </button>
                      ) : (
                        <>
                          <div className="rec-candidate__heading">
                            <span className="rec-candidate__title">
                              {tr('备选选择器', 'Fallback selectors', '備用選擇器')}
                            </span>
                            <span className="rec-candidate__count">
                              {visibleAltSlots.length + ' / ' + altSlots.length}
                            </span>
                          </div>
                          {visibleAltSlots.map((slot) => {
                            const value = manualStepCandidate(activeStep, slot)
                            return (
                              <div className="rec-candidate" key={slot}>
                                <span className="rec-candidate__slot">
                                  {tr('备选 ' + slot, 'Alt ' + slot, '備用 ' + slot)}
                                </span>
                                <span className="input-shell rec-candidate__input">
                                  <SlidersHorizontal size={14} />
                                  <input
                                    aria-label={tr(
                                      '备选选择器 ' + slot,
                                      'Fallback selector ' + slot,
                                      '備用選擇器 ' + slot
                                    )}
                                    value={value}
                                    disabled={disabled}
                                    onChange={(event) =>
                                      updateStep(activeStep.id, (current) =>
                                        updateManualStepCandidate(
                                          current,
                                          slot,
                                          event.target.value
                                        )
                                      )
                                    }
                                    placeholder={tr(
                                      '可选：备用定位方式',
                                      'Optional fallback locator',
                                      '可選：備用定位方式'
                                    )}
                                    spellCheck={false}
                                    autoComplete="off"
                                  />
                                </span>
                                <button
                                  type="button"
                                  className="icon-button icon-button--small rec-candidate__remove"
                                  onClick={() => removeCandidateRow(slot)}
                                  disabled={disabled}
                                  aria-label={tr(
                                    '移除备选选择器 ' + slot,
                                    'Remove fallback selector ' + slot,
                                    '移除備用選擇器 ' + slot
                                  )}
                                  title={tr(
                                    '移除备选选择器 ' + slot,
                                    'Remove fallback selector ' + slot,
                                    '移除備用選擇器 ' + slot
                                  )}
                                >
                                  <X size={15} />
                                </button>
                              </div>
                            )
                          })}
                          {visibleAltSlots.length < altSlots.length && (
                            <button
                              type="button"
                              className="rec-candidate__add"
                              onClick={addCandidateRow}
                              disabled={disabled}
                            >
                              <Plus size={15} />
                              {tr(
                                '添加备选选择器（可选）',
                                'Add fallback selector (optional)',
                                '新增備用選擇器（可選）'
                              )}
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}

                {activeStep.type === 'paste' && (
                  <div className="rec-field">
                    <span className="rec-field__label">
                      {tr('粘贴来源', 'Paste source', '貼上來源')}
                    </span>
                    <span className="input-shell">
                      <ClipboardPaste size={15} />
                      <ThemedSelect
                        className="rec-field__select"
                        ariaLabel={tr('粘贴来源', 'Paste source', '貼上來源')}
                        value={activeStep.source}
                        disabled={disabled}
                        options={[
                          {
                            value: 'username',
                            label: tr('保险库用户名', 'Vault username', '保險庫使用者名稱')
                          },
                          {
                            value: 'password',
                            label: tr('保险库密码', 'Vault password', '保險庫密碼')
                          },
                          {
                            value: 'literal',
                            label: tr('其他文本（需人工）', 'Other text (manual)', '其他文字（需人工）')
                          }
                        ]}
                        onChange={(value) =>
                          updateStep(activeStep.id, (current) =>
                            current.type === 'paste'
                              ? {
                                  ...current,
                                  source: value as 'username' | 'password' | 'literal'
                                }
                              : current
                          )
                        }
                      />
                    </span>
                  </div>
                )}

                {activeStep.type === 'press' && (
                  <div className="rec-field">
                    <span className="rec-field__label">
                      {tr('按键', 'Key', '按鍵')}
                    </span>
                    <span className="input-shell">
                      <KeyRound size={15} />
                      <input
                        aria-label={tr('按键', 'Key', '按鍵')}
                        value={activeStep.key}
                        disabled={disabled}
                        onChange={(event) =>
                          updateStep(activeStep.id, (current) =>
                            current.type === 'press'
                              ? { ...current, key: event.target.value }
                              : current
                          )
                        }
                        placeholder="Enter"
                        spellCheck={false}
                        autoComplete="off"
                      />
                    </span>
                  </div>
                )}

                {activeResult && (
                  <div
                    className={
                      'rec-note ' +
                      (activeResult.found ? 'rec-note--success' : 'rec-note--error')
                    }
                  >
                    <ListChecks size={15} />
                    <span>
                      {activeResult.message}
                      {activeResult.found
                        ? ' · ' +
                          tr(
                            '匹配 ' + activeResult.count + ' 个元素',
                            activeResult.count + ' element(s) matched',
                            '匹配 ' + activeResult.count + ' 個元素'
                          )
                        : ''}
                    </span>
                  </div>
                )}

                {activeStep.type !== 'acceptCertWarning' && (
                  <div className="rec-note rec-note--info">
                    <ShieldCheck size={15} />
                    <span>
                      {passwordStep
                        ? tr(
                            '密码不会显示，也不会写入日志；试跑时自动从保险库填入。',
                            'The password is never displayed or logged; it is filled from the vault during the test.',
                            '密碼不會顯示，也不會寫入日誌；試跑時自動從保險庫填入。'
                          )
                        : tr(
                            '填入的值来自保险库，不会出现在选择器或日志里。',
                            'Values come from the vault and never appear in selectors or logs.',
                            '填入的值來自保險庫，不會出現在選擇器或日誌裡。'
                          )}
                    </span>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <footer className="rec-editor__footer">
        <div className="rec-footer__actions">
          <button
            type="button"
            className="button button--ghost button--small"
            onClick={() =>
              onChange([...steps, createManualStep(nextManualStepType(steps))])
            }
            disabled={disabled}
          >
            <Plus size={13} />
            {addLabel ?? tr('添加步骤', 'Add step', '新增步驟')}
          </button>
          {onRegenerate && (
            <button
              type="button"
              className="button button--ghost button--small"
              onClick={() => onRegenerate()}
              disabled={disabled}
              title={tr('从录制重新生成', 'Regenerate from recording', '從錄製重新產生')}
            >
              <RotateCcw size={13} />
              {tr('从录制重新生成', 'Regenerate from recording', '從錄製重新產生')}
            </button>
          )}
        </div>
        <small
          className={`rec-footer__hint${busy ? ' is-loading' : ''}`}
          role={busy ? 'status' : undefined}
          aria-live={busy ? 'polite' : undefined}
        >
          {busy && <LoadingSpinner size={12} />}
          <span>
            {footerText ??
              tr(
                '改动会自动保存 · 按从上到下的顺序执行',
                'Changes save automatically · Steps run from top to bottom',
                '變更會自動儲存 · 步驟會由上到下執行'
              )}
          </span>
        </small>
      </footer>
    </section>
  )
}
