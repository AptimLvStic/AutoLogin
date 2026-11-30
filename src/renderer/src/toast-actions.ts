import type { ToastAction } from './components/Toast'
import type { Notify } from './components/Toast'

type Translate = (zh: string, en: string, tw: string) => string

/** 「打开文件 / 打开文件夹」两个动作，用于导出成功后的提示。失败时用同一个 notify 顶一条错误提示。 */
export function fileToastActions(
  tr: Translate,
  filePath?: string,
  notify?: Notify
): ToastAction[] | undefined {
  if (!filePath) return undefined
  const report = (reason: unknown): void => {
    const message = reason instanceof Error ? reason.message : String(reason ?? '')
    notify?.('error', message || tr('打开失败', 'Could not open', '無法開啟'))
  }
  return [
    {
      label: tr('打开文件', 'Open file', '開啟檔案'),
      onClick: () => {
        void window.autologin.data.openExportPath(filePath).catch(report)
      }
    },
    {
      label: tr('打开文件夹', 'Show in folder', '開啟資料夾'),
      onClick: () => {
        void window.autologin.data.revealExportPath(filePath).catch(report)
      }
    }
  ]
}
