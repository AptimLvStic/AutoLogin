import { Check, ListChecks } from 'lucide-react'
import type { RecordingStepSummary } from '@shared/types'
import { useI18n } from '../i18n'
import { Modal } from './Modal'
import { LoadingSpinner } from './LoadingSpinner'
import { recordingStepLabel } from './recording-display'

interface RecordingSummaryDialogProps {
 recordingStepCount: number; recordingElapsed: string; recordingSteps: RecordingStepSummary[]; recordingName: string; replaceRecipeId: string | null; replaceRecipeName?: string; recordingSaveStage: string; recordingError: string; recordingSaveFailed: boolean; recordingStatusBusy: boolean; recordingRetryBlocked: boolean; finishing: boolean; busy: boolean; onClose: () => void; onNameChange: (value: string) => void; onQueryStatus: () => Promise<void>; onCloseEditor: () => void; onFinish: () => Promise<void>
}
export function RecordingSummaryDialog({recordingStepCount, recordingElapsed, recordingSteps, recordingName, replaceRecipeId, replaceRecipeName, recordingSaveStage, recordingError, recordingSaveFailed, recordingStatusBusy, recordingRetryBlocked, finishing, busy, onClose, onNameChange, onQueryStatus, onCloseEditor, onFinish}: RecordingSummaryDialogProps): React.JSX.Element {
  const { tr } = useI18n()
  return (
        <Modal
          title={tr('保存录制流程', 'Save recorded flow', '儲存錄製流程')}
          eyebrow={tr('录制流程', 'RECORDING SUMMARY', '錄製流程')}
          width="560px"
          className="recording-summary-dialog"
          onClose={() => {
            onClose()
          }}
        >
          <div className="recording-summary">
            <div className="recording-summary__meta">
              <span>
                {recordingStepCount} {tr('个步骤', 'steps', '個步驟')}
              </span>
              <span>{recordingElapsed}</span>
              <span className="recording-summary__safe-status">
                <Check size={11} />
                {tr(
                  '草稿已实时保存到磁盘',
                  'Draft saved to disk in real time',
                  '草稿已即時儲存到磁碟'
                )}
              </span>
            </div>
            {recordingSteps.length === 0 ? (
              <p className="recording-summary__empty">
                {tr(
                  '还没有捕捉到可回放步骤。返回浏览器完成一次登录后再结束录制。',
                  'No replayable steps were captured. Complete a sign-in in the browser first.',
                  '還沒有捕捉到可回放步驟。返回瀏覽器完成一次登入後再結束錄製。'
                )}
              </p>
            ) : (
              <ol className="recording-summary__steps">
                {recordingSteps.map((step, index) => (
                  <li key={step.id}>
                    <span>{String(index + 1).padStart(2, '0')}</span>
                    <strong>{recordingStepLabel(step, tr)}</strong>
                    <small>
                      {step.selectorLabel ??
                        (step.type === 'acceptCertWarning'
                          ? tr('浏览器证书提醒页', 'Browser certificate page', '瀏覽器憑證提醒頁')
                          : tr('页面操作', 'Page action', '頁面操作'))}
                    </small>
                  </li>
                ))}
              </ol>
            )}
            <label className="field recording-summary__name">
              <span className="field__label">
                {tr('流程名称', 'Flow name', '流程名稱')}
              </span>
              <span className="input-shell">
                <ListChecks size={15} />
                <input
                  value={recordingName}
                  onChange={(event) => {
                    onNameChange(event.target.value)
                  }}
                  maxLength={60}
                  autoFocus
                  placeholder={tr('例如：生产环境登录', 'For example: Production sign-in', '例如：生產環境登入')}
                />
              </span>
            </label>
            <p className="recording-summary__privacy">
              {replaceRecipeId
                ? tr(
                    `保存后会替换「${
                      replaceRecipeName ?? '原流程'
                    }」的原步骤；流程名称仍用上面的输入。`,
                    'Saving replaces the steps of the original flow; the name above is kept.',
                    '儲存後會替換原流程的步驟；流程名稱仍用上面的輸入。'
                  )
                : tr(
                    '摘要只展示步骤类型与定位信息，不包含账号、密码或页面输入的明文。',
                    'The summary only contains step types and selectors, never credentials or entered values.',
                    '摘要只顯示步驟類型與定位資訊，不包含帳號、密碼或頁面輸入的明文。'
                  )}
            </p>
            {finishing && (
              <div className="recording-save-progress" role="status" aria-live="polite">
                <LoadingSpinner size={14} />
                <span>
                  <strong>{recordingSaveStage}</strong>
                  <small>
                    {tr(
                      '保存期间可以关闭摘要或编辑页；录制状态会保留在顶部录制浮条。',
                      'You can close this summary or the editor while saving. Recording remains available in the top recording bar.',
                      '儲存期間可以關閉摘要或編輯頁；錄製狀態會保留在頂部錄製浮條。'
                    )}
                  </small>
                </span>
              </div>
            )}
            {recordingError && (
              <p className="form-error" role="alert">
                {recordingError}
              </p>
            )}
          </div>
          <div className="modal-actions">
            <button
              type="button"
              className="button button--ghost"
              onClick={() => {
                onClose()
              }}
              disabled={finishing}
            >
              {tr('继续录制', 'Continue recording', '繼續錄製')}
            </button>
            {recordingSaveFailed && (
              <>
                <button
                  type="button"
                  className={`button button--danger-ghost${
                    recordingStatusBusy ? ' is-loading' : ''
                  }`}
                  onClick={() => void onQueryStatus()}
                  disabled={recordingStatusBusy || busy}
                  aria-busy={recordingStatusBusy}
                >
                  {recordingStatusBusy && <LoadingSpinner size={14} />}
                  {recordingStatusBusy
                    ? tr('正在查询…', 'Checking…', '正在查詢…')
                    : tr('查询保存状态', 'Check save status', '查詢儲存狀態')}
                </button>
                <button
                  type="button"
                  className="button button--danger-ghost"
                  onClick={onCloseEditor}
                >
                  {tr('关闭编辑页', 'Close editor', '關閉編輯頁')}
                </button>
              </>
            )}
            <button
              type="button"
              className={`button button--primary${
                finishing ? ' is-loading' : ''
              }`}
              onClick={() => void onFinish()}
              disabled={
                busy ||
                recordingRetryBlocked ||
                recordingStepCount === 0 ||
                !recordingName.trim()
              }
              aria-busy={finishing}
            >
              {finishing && (
                <LoadingSpinner size={14} />
              )}
              {finishing
                ? tr('正在保存…', 'Saving…', '正在儲存…')
                : recordingRetryBlocked
                  ? tr('请稍候…', 'Please wait…', '請稍候…')
                  : tr('完成录制', 'Finish recording', '完成錄製')}
            </button>
          </div>
        </Modal>
  )
}
