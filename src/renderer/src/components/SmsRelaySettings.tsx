import { useEffect, useRef, useState, type Ref } from 'react'
import { Activity, ArrowDown, BookOpen, ChevronDown, Copy, Eye, EyeOff, Inbox, KeyRound, Monitor, Smartphone, Terminal } from 'lucide-react'
import { SMS_RELAY_FAILURES, SMS_RELAY_PATH, SMS_RELAY_PORT, type SmsRelayState } from '@shared/sms-relay'
import { useI18n } from '../i18n'
import { SettingsDomainCard, SettingsRow } from './SettingsPrimitives'
import { LoadingSpinner } from './LoadingSpinner'
import { copySmsCode, formatSmsTime, SmsRelayCodeCard, smsListenerHint, useSmsClock } from './SmsRelayInbox'

type SmsPlatform = 'iphone' | 'android'
const FUNNEL_FLAGS = `--bg --set-path=${SMS_RELAY_PATH}`
const SMS_LOOPBACK_URL = `http://127.0.0.1:${SMS_RELAY_PORT}${SMS_RELAY_PATH}`

export function SmsRelaySettingsPage(): React.JSX.Element {
  const guideRef = useRef<HTMLDetailsElement>(null)
  return (
    <div className="sms-settings">
      <SmsRelaySettings onOpenGuide={() => {
        if (!guideRef.current) return
        guideRef.current.open = true
        guideRef.current.scrollIntoView?.({ block: 'start' })
        guideRef.current.querySelector('summary')?.focus()
      }} />
      <SmsRelaySetupGuide guideRef={guideRef} />
    </div>
  )
}

function SmsGuideSnippet({ value, label }: { value: string; label?: string }): React.JSX.Element {
  const { tr } = useI18n()
  const [feedback, setFeedback] = useState('')
  return <div className="sms-guide__snippet">
    <strong>{label ?? tr('示例', 'Example', '範例')}</strong>
    <button type="button" className="button button--ghost" onClick={() => {
      setFeedback('')
      void Promise.resolve().then(() => navigator.clipboard.writeText(value)).then(
        () => setFeedback(tr('已复制', 'Copied', '已複製')),
        () => setFeedback(tr('无法复制，请选中文字后手动复制。', 'Copy failed. Select and copy the text manually.', '無法複製，請選取文字後手動複製。'))
      )
    }}><Copy aria-hidden="true" />{tr('复制', 'Copy', '複製')}</button>
    <pre tabIndex={0}><code>{value}</code></pre>
    {feedback && <span role="status">{feedback}</span>}
  </div>
}

function SmsRelaySetupGuide({ guideRef }: {
  guideRef: Ref<HTMLDetailsElement>
}): React.JSX.Element {
  const { tr } = useI18n()
  const [platform, setPlatform] = useState<SmsPlatform>('iphone')
  const [step, setStep] = useState(0)
  const steps = [
    { icon: Monitor, label: tr('填入地址', 'Enter URL', '填入位址') },
    { icon: Smartphone, label: tr('配置手机', 'Set up the phone', '設定手機') },
    { icon: Terminal, label: tr('验证收件', 'Verify delivery', '驗證收件') },
  ]
  return (
    <details ref={guideRef} className="settings-card sms-guide" data-settings-target="sms-setup-guide">
      <summary>
        <BookOpen aria-hidden="true" />
        <span>{tr('配置指引', 'Setup guide', '設定指南')}<small>
          {tr('已有 Funnel 地址？直接在手机上填入并试发。', 'Already have a Funnel URL? Enter it on your phone and send a test.', '已有 Funnel 位址？直接在手機上填入並試傳。')}
        </small></span>
        <ChevronDown className="sms-guide__chevron" aria-hidden="true" />
      </summary>
      <div className="sms-guide__navigation" role="group" aria-label={tr('配置步骤', 'Setup steps', '設定步驟')}>
        {steps.map(({ icon: Icon, label }, index) => (
          <button key={index} type="button" className="button" aria-current={step === index ? 'step' : undefined}
            onClick={() => setStep(index)}><span aria-hidden="true">{index + 1}</span><Icon aria-hidden="true" />{label}</button>
        ))}
      </div>
      <ol className="sms-guide__steps">
        <li className="sms-guide__step" hidden={step !== 0}>
          <h3><Monitor aria-hidden="true" />{tr('1. 复用已有 HTTPS 地址', '1. Reuse your HTTPS URL', '1. 沿用既有 HTTPS 位址')}</h3>
          <SmsGuideIllustration title={tr('手机发送动作 · 地址栏', 'Phone sending action · URL field', '手機傳送動作 · 位址欄')} rows={[
            ['URL', `https://your-device.example.ts.net${SMS_RELAY_PATH}`],
            [tr('方法', 'Method', '方法'), 'POST'],
          ]} />
          <p>{tr('把示意地址替换成你之前配置好的完整 Funnel 地址。同一个地址可用于 Wi-Fi 和移动数据，不用选网络模式，也不用运行命令。手机不要填写 127.0.0.1。', 'Replace the example with your existing full Funnel URL. Use it on Wi-Fi or mobile data without choosing a network mode or running commands. Do not enter 127.0.0.1 on the phone.', '將示意位址換成你之前設定好的完整 Funnel 位址。Wi-Fi 和行動數據可用同一位址，不必選網路模式或執行指令。手機不要填寫 127.0.0.1。')}</p>
          <p>{tr('保持 AutoLogin 窗口打开。已配对就沿用现有密钥；尚未开启接收时，先点「开启并生成密钥」。', 'Keep AutoLogin open. Reuse your current key if paired; if reception is off, select Enable and generate key.', '保持 AutoLogin 視窗開啟。已配對就沿用現有金鑰；尚未開啟接收時，先點「開啟並產生金鑰」。')}</p>
          <details className="sms-guide__advanced">
          <summary>{tr('还没有地址？查看电脑配置', 'No URL yet? See PC setup', '還沒有位址？查看電腦設定')}</summary>
          <h4>{tr('在电脑配置 Tailscale Funnel', 'Set up Tailscale Funnel on the PC', '在電腦設定 Tailscale Funnel')}</h4>
          <p>{tr(
            'Funnel 会公开接收地址，即使手机和电脑在同一 Wi-Fi 下也是如此。不要分享配对密钥。手机无需安装 Tailscale 或额外证书。',
            'Funnel makes the receiving URL public, even on the same Wi-Fi. Do not share the pairing key. The phone needs neither Tailscale nor an additional certificate.',
            'Funnel 會公開接收位址，即使手機和電腦在同一 Wi-Fi 下也是如此。不要分享配對金鑰。手機無需安裝 Tailscale 或額外憑證。'
          )}</p>
          <ol>
            <li>{tr('先点「开启并生成密钥」；已开启就点「复制配对密钥」，无需更换。保持 AutoLogin 主窗口打开；密钥只填在手机发送动作里，不写进命令。', 'Select Enable and generate key, or Copy pairing key if enabled. Keep the AutoLogin main window open. Put the key only in the phone sending action, not in commands.', '先點「開啟並產生金鑰」；已開啟就點「複製配對金鑰」，無需更換。保持 AutoLogin 主視窗開啟；金鑰只填在手機傳送動作裡，不寫進指令。')}</li>
            <li>{tr('在 Windows 安装并登录 Tailscale，打开终端检查已有 Funnel 和 Serve 路由。已有正确的 Funnel 路由就复用；若同一 HTTPS 端口已有其他服务，不要覆盖或转为公开。', 'Install and sign in to Tailscale on Windows. In a terminal, check existing Funnel and Serve routes. Reuse the correct Funnel route; do not overwrite or make other services on the same HTTPS port public.', '在 Windows 安裝並登入 Tailscale，開啟終端機檢查既有 Funnel 和 Serve 路由。已有正確的 Funnel 路由就沿用；若同一 HTTPS 連接埠已有其他服務，不要覆蓋或轉為公開。')}
              <SmsGuideSnippet label={tr('检查现有配置', 'Check existing setup', '檢查現有設定')} value="tailscale funnel status" />
              <SmsGuideSnippet label={tr('检查 Serve 路由', 'Check Serve routes', '檢查 Serve 路由')} value="tailscale serve status" />
            </li>
            <li>{tr('尚未配置且没有冲突时，运行启动命令并按 Tailscale 提示授权。再次运行状态命令，确认 /sms-code 已公开并指向本机短信接收地址。', 'If unconfigured and there is no conflict, run the start command and follow the Tailscale authorization prompts. Check status again to confirm /sms-code is public and points to the local SMS receiver.', '尚未設定且沒有衝突時，執行啟動指令並依 Tailscale 提示授權。再次執行狀態指令，確認 /sms-code 已公開並指向本機簡訊接收位址。')}
              <SmsGuideSnippet label={tr('启动 Funnel', 'Start Funnel', '啟動 Funnel')} value={`tailscale funnel ${FUNNEL_FLAGS} ${SMS_LOOPBACK_URL}`} />
            </li>
            <li>{tr('手机填写输出中以 /sms-code 结尾的完整 HTTPS 地址。不要重复追加路径，也不要填 127.0.0.1。同一地址适用于 Wi-Fi 和移动数据。', 'On the phone, use the full HTTPS URL ending in /sms-code from the output. Do not append the path again or use 127.0.0.1. Use the same URL on Wi-Fi and mobile data.', '手機填寫輸出中以 /sms-code 結尾的完整 HTTPS 位址。不要重複附加路徑，也不要填 127.0.0.1。同一位址適用於 Wi-Fi 和行動數據。')}</li>
          </ol>
          </details>
        </li>
        <li className="sms-guide__step" hidden={step !== 1}>
          <h3><Smartphone aria-hidden="true" />{tr('2. 设置手机转发', '2. Set up phone forwarding', '2. 設定手機轉發')}</h3>
          <div className="segmented-control" role="group" aria-label={tr('手机系统', 'Phone platform', '手機系統')}>
            <button type="button" aria-pressed={platform === 'iphone'} className={platform === 'iphone' ? 'is-active' : ''} onClick={() => setPlatform('iphone')}>iPhone</button>
            <button type="button" aria-pressed={platform === 'android'} className={platform === 'android' ? 'is-active' : ''} onClick={() => setPlatform('android')}>Android</button>
          </div>
          <SmsGuideIllustration title={platform === 'iphone'
            ? tr('获取 URL 内容', 'Get Contents of URL', '取得 URL 的內容')
            : 'Tasker · HTTP Request'} rows={[
            [tr('方法', 'Method', '方法'), 'POST'],
            ['Authorization', `Bearer ${tr('你的配对密钥', '<your pairing key>', '你的配對金鑰')}`],
            ['Content-Type', 'application/json'],
            ...(platform === 'iphone' ? [
              [tr('请求体', 'Request Body', '要求本文'), 'JSON'],
              [tr('新增文本字段', 'Add text field', '新增文字欄位'), 'code → 012345'],
            ] as [string, string][] : [['Body', '{"code":"012345"}'] as [string, string]]),
          ]} />
          {platform === 'android' ? (
            <section className="sms-guide__platform">
              <h4>Android · Tasker</h4>
              <ol>
                <li>{tr('允许 Tasker 接收短信和后台运行。在 Tasks 新建发送任务；如果 %par1 未设置，就用 Variable Set 将它设为 012345，供手动试发。', 'Allow Tasker to receive SMS and run in the background. Create a sending task in Tasks. If %par1 is not set, use Variable Set to set it to 012345 for the manual test.', '允許 Tasker 接收簡訊和背景執行。在 Tasks 新增傳送任務；若 %par1 未設定，就用 Variable Set 將它設為 012345，供手動試傳。')}</li>
                <li>{tr('在同一任务添加 HTTP Request：方法选 POST，填写 Funnel 地址和下方请求头，Body 填 {"code":"%par1"}。', 'Add HTTP Request to the same task: select POST, enter the Funnel URL and the headers below, and set Body to {"code":"%par1"}.', '在同一任務新增 HTTP Request：方法選 POST，填寫 Funnel 位址和下方標頭，Body 填 {"code":"%par1"}。')}</li>
              </ol>
            </section>
          ) : (
            <section className="sms-guide__platform">
              <h4>{tr('iPhone · 快捷指令', 'iPhone · Shortcuts', 'iPhone · 捷徑')}</h4>
              <ol>
                <li>{tr('新建独立的发送快捷指令。添加「如果」：快捷指令输入有值时，将输入设为验证码文本；否则用「文本」动作设为 012345，供手动试发。', 'Create a standalone sending shortcut. Add an If action: when Shortcut Input has a value, use it as the code text; otherwise use a Text action with 012345 for the manual test.', '新增獨立的傳送捷徑。加入「如果」：捷徑輸入有值時，將輸入設為驗證碼文字；否則用「文字」動作設為 012345，供手動試傳。')}</li>
                <li>{tr('在「如果」之后添加「获取 URL 内容」：填 Funnel 地址，方法选 POST，添加下方请求头，请求体选 JSON，将 code 设为文本并绑定上一步的验证码。', 'After If, add Get Contents of URL: enter the Funnel URL, select POST, add the headers below, choose JSON, and bind the text field code to the code from the previous action.', '在「如果」之後加入「取得 URL 的內容」：填 Funnel 位址，方法選 POST，加入下方標頭，要求本文選 JSON，將 code 設為文字並綁定上一步的驗證碼。')}</li>
              </ol>
            </section>
          )}
          <p>{tr('把 <PAIRING_KEY> 换成现有密钥，只在发送动作内填写一次。code 必须是文本以保留前导零，不发送整条短信。保存后进入「验证收件」手动试发。', 'Replace <PAIRING_KEY> with your current key in this one sending action. Keep code as text to preserve leading zeros; do not send the whole SMS. Save and go to Verify delivery for the manual test.', '將 <PAIRING_KEY> 換成現有金鑰，只在傳送動作內填寫一次。code 必須是文字以保留開頭的零，不傳送整則簡訊。儲存後進入「驗證收件」手動試傳。')}</p>
          <SmsGuideSnippet label={tr('请求头', 'Request headers', '要求標頭')} value={'Authorization: Bearer <PAIRING_KEY>\nContent-Type: application/json'} />
          <SmsGuideSnippet label={tr('JSON 请求体', 'JSON body', 'JSON 要求本文')} value={'{"code":"012345"}'} />
        </li>
        <li className="sms-guide__step" hidden={step !== 2}>
          <h3><Terminal aria-hidden="true" />{tr('3. 用手机验证收件', '3. Verify delivery from the phone', '3. 用手機驗證收件')}</h3>
          <h4>{tr('第一关：手动试发', 'Check 1: Send manually', '第一關：手動試傳')}</h4>
          <SmsGuideIllustration title={tr('AutoLogin · 收件验收', 'AutoLogin · Delivery check', 'AutoLogin · 收件驗收')} rows={[
            [tr('试发验证码', 'Test code', '試傳驗證碼'), '012345'],
            [tr('接收时间', 'Received at', '接收時間'), tr('应与本次试发一致', 'Should match this test', '應與本次試傳一致')],
          ]} />
          <p>{tr('在手机上直接运行步骤 2 的发送动作。在本页「收件验收」核对验证码 012345 和本次接收时间，两项都对再继续。', 'Run the sending action from step 2 directly on the phone. In Delivery check on this page, verify that the code is 012345 and that the receipt time matches this test before continuing.', '在手機上直接執行步驟 2 的傳送動作。在本頁「收件驗收」核對驗證碼 012345 和本次接收時間，兩項都相符再繼續。')}</p>
          <h4>{tr('第二关：接入短信自动化', 'Check 2: Verify SMS automation', '第二關：接入簡訊自動化')}</h4>
          <SmsGuideIllustration title={tr('短信触发 → 提取 → 发送', 'Message trigger → Match → Send', '簡訊觸發 → 擷取 → 傳送')} rows={[
            [tr('收到测试短信', 'Receive test message', '收到測試簡訊'), '【示例系统】验证码 076543'],
            [tr('只匹配到一项', 'Exactly one match', '只有一個符合項目'), '076543'],
            [tr('传入发送动作', 'Pass to sending action', '傳入傳送動作'), 'code → 076543'],
          ]} />
          <p>{tr('先为一个站点配置可信发件人和站点签名。测试时用你控制的另一部手机作为发件人，签名用「示例系统」；通过后换成站点实际的发件人、签名和验证码格式。', 'Start with one site and filter by trusted sender and site signature. For testing, use another phone you control as the sender and “示例系统” as the signature. After it passes, use the site’s actual sender, signature, and code format.', '先為一個站點設定可信寄件人和站點簽名。測試時用你控制的另一部手機作為寄件人，簽名用「示例系统」；通過後換成站點實際的寄件人、簽名和驗證碼格式。')}</p>
          {platform === 'android' ? <ol>
            <li>{tr('在 Tasker 建立 Event → Phone → Received Text，类型选 SMS，填写 Sender；Content 填 *示例系统* 或对应站点签名。', 'In Tasker, create Event → Phone → Received Text, select SMS, set Sender, and enter *示例系统* or the site signature pattern in Content.', '在 Tasker 建立 Event → Phone → Received Text，類型選 SMS，填寫 Sender；Content 填 *示例系统* 或對應站點簽名。')}</li>
            <li>{tr('在关联任务用 Variable Search Replace 从 %evtprm3 查找下方正则，关闭替换、将匹配存入 %codes；仅当 %codes(#) 等于 1 时，用 Perform Task 调用步骤 2 的发送任务，Parameter 1 填 %codes(1)。', 'In the linked task, use Variable Search Replace on %evtprm3 with the pattern below. Disable replacement and store matches in %codes. Only if %codes(#) is 1, use Perform Task to call the step 2 task with %codes(1) as Parameter 1.', '在關聯任務用 Variable Search Replace 從 %evtprm3 搜尋下方正規表示式，關閉取代、將比對結果存入 %codes；僅當 %codes(#) 等於 1 時，用 Perform Task 呼叫步驟 2 的傳送任務，Parameter 1 填 %codes(1)。')}</li>
          </ol> : <ol>
            <li>{tr('在「快捷指令 → 自动化」新建「信息」自动化，设置发件人和「信息包含」（填站点签名，不填正则），选择「立即运行」。', 'In Shortcuts → Automation, create a Message automation, set Sender and Message Contains (use the site signature, not a regex), and select Run Immediately.', '在「捷徑 → 自動化」新增「訊息」自動化，設定寄件人和「訊息包含」（填站點簽名，不填正規表示式），選擇「立即執行」。')}</li>
            <li>{tr('对触发短信的正文使用「匹配文本」。仅在匹配数为 1 时，取第一项作为文本，用「运行快捷指令」传入步骤 2 的发送快捷指令。', 'Use Match Text on the triggering message body. Only when there is one match, pass the first match as text to the step 2 sending shortcut via Run Shortcut.', '對觸發簡訊的正文使用「比對文字」。僅在比對數為 1 時，取第一項作為文字，用「執行捷徑」傳入步驟 2 的傳送捷徑。')}</li>
          </ol>}
          <SmsGuideSnippet label={tr('测试短信的匹配正则', 'Pattern for the test SMS', '測試簡訊的比對正規表示式')} value={'(?<=验证码 )[0-9]{4,8}(?![0-9])'} />
          <SmsGuideSnippet label={tr('从另一部手机发来的测试短信', 'Test SMS to send from another phone', '從另一部手機傳來的測試簡訊')} value="【示例系统】验证码 076543" />
          <p>{tr('不手动运行发送动作；收到测试短信后，在本页「收件验收」核对 076543 和本次接收时间。先用当前网络验证；移动数据、锁屏按需补测，一次通过不代表其他场景也通过。新增站点时复用同一发送动作。', 'Do not run the sending action manually. After the test SMS arrives, verify 076543 and the new receipt time in Delivery check on this page. Start with your current network; retest on mobile data or while locked as needed. One pass does not verify other scenarios. Reuse the same sending action for more sites.', '不要手動執行傳送動作；收到測試簡訊後，在本頁「收件驗收」核對 076543 和本次接收時間。先用目前網路驗證；行動數據、鎖定畫面按需補測，一次通過不代表其他情境也通過。新增站點時沿用同一傳送動作。')}</p>
          <details className="sms-guide__advanced">
            <summary>{tr('排查失败与电脑本机测试', 'Troubleshooting and local PC test', '排查失敗與電腦本機測試')}</summary>
            <ol>
              <li>{tr('拿不到 Funnel 地址：检查电脑是否已登录 Tailscale、是否有权限启用 Funnel，以及状态是否显示 /sms-code 已公开。', 'No Funnel URL: check that the PC is signed in to Tailscale, has permission to enable Funnel, and shows /sms-code as public in status.', '拿不到 Funnel 位址：檢查電腦是否已登入 Tailscale、是否有權限啟用 Funnel，以及狀態是否顯示 /sms-code 已公開。')}</li>
              <li>{tr('手动试发无收件：检查手机网络、完整 HTTPS 地址和 AutoLogin 本机监听。超时或证书错误时不要关闭证书校验。', 'Manual test did not arrive: check the phone network, full HTTPS URL, and the AutoLogin listener. Do not disable certificate verification on a timeout or certificate error.', '手動試傳無收件：檢查手機網路、完整 HTTPS 位址和 AutoLogin 本機監聽。逾時或憑證錯誤時不要關閉憑證驗證。')}</li>
              <li>{tr('手动成功但短信未触发：检查发件人和签名、短信权限或立即运行设置、是否只匹配到一个验证码，以及验证码是否传入同一发送动作。', 'Manual test passed but SMS did not trigger: check sender and signature, SMS permission or Run Immediately, that exactly one code matched, and that it was passed to the same sending action.', '手動成功但簡訊未觸發：檢查寄件人和簽名、簡訊權限或立即執行設定、是否只比對到一個驗證碼，以及驗證碼是否傳入同一傳送動作。')}</li>
            </ol>
            <p>{tr('如果已收到 HTTP 响应，再对照状态码：', 'If you received an HTTP response, check its status code:', '如果已收到 HTTP 回應，再對照狀態碼：')}</p>
            <dl className="sms-guide__diagnostics">
              <dt>204</dt><dd>{tr('请求已接收；同码重发会刷新收件时间。请在「收件验收」核对。', 'Request received; resending the same code refreshes its receipt time. See Delivery check.', '要求已接收；重傳同碼會更新收件時間。請在「收件驗收」核對。')}</dd>
              <dt>413</dt><dd>{tr('请求体过大。只发送验证码及可选标签，不发送短信正文。', 'Body too large. Send only the code and optional labels, not the SMS body.', '要求本文過大。只傳送驗證碼及選填標籤，不傳送簡訊正文。')}</dd>
              <dt>400 / 415</dt><dd>{tr('检查 JSON 和 Content-Type；code 应为带引号的 4–8 位数字。', 'Check JSON and Content-Type. code must be a quoted string of 4–8 digits.', '檢查 JSON 和 Content-Type；code 應為加上引號的 4–8 位數字。')}</dd>
              <dt>401</dt><dd>{tr('检查 Bearer 后有一个空格，并使用当前配对密钥。', 'Use one space after Bearer and the current pairing key.', '檢查 Bearer 後有一個空格，並使用目前配對金鑰。')}</dd>
              <dt>404</dt><dd>{tr('确认使用 POST，且请求和代理目标都以 /sms-code 结尾。', 'Use POST and make sure both the request and proxy target end in /sms-code.', '確認使用 POST，且要求和代理目標都以 /sms-code 結尾。')}</dd>
              <dt>423 / 502</dt><dd>{tr('确认 AutoLogin 窗口仍打开，检查本机监听和代理目标。', 'Check that AutoLogin is open, the local listener is running, and the proxy target is correct.', '確認 AutoLogin 視窗仍開啟，檢查本機監聽和代理目標。')}</dd>
            </dl>
            <p>{tr('仅在电脑上向回环地址发送 POST，沿用步骤 2 的请求头和合成 JSON。本机成功不代表手机可连通，仍需用手机试发。', 'Only on the PC, POST to the loopback URL with the headers and synthetic JSON from step 2. Local success does not verify phone reachability; test from the phone.', '僅在電腦上向回環位址傳送 POST，沿用步驟 2 的標頭和合成 JSON。本機成功不代表手機可連通，仍須用手機試傳。')}</p>
            <SmsGuideSnippet value={SMS_LOOPBACK_URL} />
            <p>{tr('不用时关闭短信路径的 Funnel，并确认状态不再显示该公开路径。密钥疑似泄露时，在 AutoLogin 更换密钥并更新每台手机的发送配置。', 'When no longer needed, turn off Funnel for the SMS path and verify that it is no longer public. If the key may have leaked, rotate it in AutoLogin and update the sending configuration on each phone.', '不用時關閉簡訊路徑的 Funnel，並確認狀態不再顯示該公開路徑。金鑰疑似外洩時，在 AutoLogin 更換金鑰並更新每部手機的傳送設定。')}</p>
            <SmsGuideSnippet label={tr('关闭本指引创建的 Funnel 路径', 'Turn off the Funnel route from this guide', '關閉本指南建立的 Funnel 路徑')} value={`tailscale funnel ${FUNNEL_FLAGS} off`} />
          </details>
        </li>
      </ol>
    </details>
  )
}

function SmsGuideIllustration({ title, rows }: { title: string; rows: [string, string][] }): React.JSX.Element {
  const { tr } = useI18n()
  return <figure className="sms-guide__illustration">
    <figcaption><strong>{title}</strong><span>{tr('操作示意', 'Illustration', '操作示意')}</span></figcaption>
    <dl>{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><code>{value}</code></dd></div>)}</dl>
  </figure>
}

function SmsRelaySettings({ onOpenGuide }: {
  onOpenGuide: () => void
}): React.JSX.Element {
  const { tr, language } = useI18n()
  const api = window.autologin.smsRelay
  const [state, setState] = useState<SmsRelayState>()
  const [busy, setBusy] = useState(false)
  const [stateError, setStateError] = useState(false)
  const [confirmedAction, setConfirmedAction] = useState<'pair' | 'disable'>()
  const [token, setToken] = useState('')
  const [keyVisible, setKeyVisible] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [keyCopied, setKeyCopied] = useState(false)
  const [keyUnavailable, setKeyUnavailable] = useState(false)

  useEffect(() => {
    if (!keyCopied) return
    const timer = window.setTimeout(() => setKeyCopied(false), 1600)
    return () => window.clearTimeout(timer)
  }, [keyCopied])

  useEffect(() => {
    let active = true
    let revision = 0
    const refresh = (): void => {
      const requested = ++revision
      void api.state().then((next) => {
        if (!active || requested !== revision) return
        setState(next)
        setStateError(false)
      }).catch(() => {
        if (active && requested === revision) setStateError(true)
      })
    }
    const unsubscribe = api.onChanged(refresh)
    window.addEventListener('focus', refresh)
    refresh()
    return () => {
      active = false
      unsubscribe()
      window.removeEventListener('focus', refresh)
    }
  }, [api])

  async function run(action?: () => Promise<void>, failure?: string): Promise<void> {
    setBusy(true)
    setFeedback('')
    setKeyCopied(false)
    setKeyVisible(false)
    try {
      await action?.()
      try {
        setState(await api.state())
        setStateError(false)
      } catch {
        setStateError(true)
        setFeedback((!action && failure) || tr('操作已完成，但状态刷新失败，请重新检查。', 'Action completed, but status could not refresh. Check again.', '操作已完成，但狀態重新整理失敗，請重新檢查。'))
      }
    } catch {
      setFeedback(failure ?? tr('短信接收配置操作失败，请重试。', 'Could not update SMS reception. Try again.', '簡訊接收設定操作失敗，請重試。'))
    } finally {
      setBusy(false)
    }
  }

  const receiving = !stateError && state?.enabled && state.listening
  const now = useSmsClock(state?.entries)
  const entries = state?.entries.filter((entry) => entry.expiresAt > now) ?? []
  const recent = entries.at(-1)
  const tone = stateError ? 'error' : !state ? 'loading' : receiving ? 'listening' : state.enabled ? 'warning' : 'off'
  const listenerHint = smsListenerHint(state?.listenerError, tr)
  const acquireKey = async (): Promise<string> => {
    try {
      const value = state?.keyRecoverable ? await api.readPairingKey() : token
      if (!value) throw new Error('No recoverable pairing key')
      setKeyUnavailable(false)
      return value
    } catch {
      setToken('')
      setKeyUnavailable(true)
      throw new Error('Pairing key unavailable')
    }
  }
  const statusLabel = stateError
    ? tr('无法读取状态', 'Status unavailable', '無法讀取狀態')
    : !state
      ? tr('正在读取…', 'Loading…', '正在讀取…')
      : !state.enabled
        ? tr('已关闭', 'Off', '已關閉')
        : !state.listening
          ? tr('监听未启动', 'Listener unavailable', '監聽未啟動')
          : tr('仅本机监听就绪', 'Local listener only', '僅本機監聽就緒')
  return (
    <SettingsDomainCard searchId="sms-code-sync" title={tr('接收与配对', 'Reception and pairing', '接收與配對')}>
      <div className="sms-settings__overview">
      <section className="sms-settings__tile" data-settings-target="sms-local-listener">
      <h3><Monitor aria-hidden="true" />{tr('电脑接收状态', 'PC reception status', '電腦接收狀態')}</h3>
      <div className="sms-settings__actions">
        <span className={`sms-settings__status is-${tone}`} role="status">{statusLabel}</span>
        {stateError && <button type="button" className="button" disabled={busy} onClick={() => void run(undefined,
          tr('仍无法读取本机状态，请重启 AutoLogin 后重试。', 'Status is still unavailable. Restart AutoLogin and try again.', '仍無法讀取本機狀態，請重新啟動 AutoLogin 後再試。'))}>{tr('重新检查', 'Check again', '重新檢查')}</button>}
        {!stateError && state?.enabled && !state.listening && <button type="button" className="button" disabled={busy} onClick={() => void run(api.retry)}>
          {tr('重试监听', 'Retry listener', '重試監聽')}
        </button>}
      </div>
      <p>{tr('这里只检查电脑监听，不代表手机可连通。', 'This checks the PC listener, not phone connectivity.', '這裡只檢查電腦監聽，不代表手機可連線。')}</p>
      {listenerHint && <p className="sms-settings__notice is-warning" role="status">{listenerHint}</p>}
      </section>
      <section className="sms-settings__tile" data-settings-target="sms-delivery-check">
      <h3><Inbox aria-hidden="true" />{tr('收件验收', 'Delivery check', '收件驗收')}</h3>
        <p role="status">{stateError
          ? tr('状态暂不可用', 'Status unavailable', '狀態暫不可用')
          : !receiving
          ? tr('等待本机监听就绪', 'Waiting for the local listener', '等待本機監聽就緒')
          : recent
            ? `${tr('最近收到', 'Last received', '最近收到')} ${formatSmsTime(recent.receivedAt, language)}`
            : state?.lastReceivedAt
              ? `${tr('上次收到：', 'Last received: ', '上次收到：')}${new Date(state.lastReceivedAt).toLocaleTimeString(language)} · ${tr('当前无有效码', 'No active code', '目前無有效碼')}`
              : tr('暂无有效收件，请用手机发送测试码', 'No active delivery; send a test code from your phone', '暫無有效收件，請用手機傳送測試碼')}</p>
      {receiving && recent && <SmsRelayCodeCard key={recent.id} entry={recent} locale={language} tr={tr} onCopy={() => copySmsCode(recent.id)} />}
      {receiving && entries.length > 1 && <p>{tr(
        `另有 ${entries.length - 1} 条有效验证码，可在任务状态查看。`,
        `${entries.length - 1} more active codes are available in Task Status.`,
        `另有 ${entries.length - 1} 條有效驗證碼，可在任務狀態查看。`
      )}</p>}
      <button type="button" className="button button--ghost sms-settings__guide-link" onClick={onOpenGuide}><ArrowDown aria-hidden="true" />{tr('打开指引', 'Open guide', '開啟指南')}</button>
      </section>
      </div>
      <details className="sms-guide__advanced sms-settings__diagnostics">
        <summary><Activity aria-hidden="true" />{tr('本机请求诊断', 'Local request diagnostics', '本機要求診斷')}<ChevronDown aria-hidden="true" /></summary>
        {!stateError && state?.failures ? <dl className="sms-guide__diagnostics">
          {SMS_RELAY_FAILURES.filter((status) => state.failures?.[status]).map((status) => {
            const failure = state.failures?.[status]
            return <div key={status}><dt>HTTP {status}</dt><dd>{failure?.count} · {new Date(failure!.lastAt).toLocaleTimeString(language)}</dd></div>
          })}
        </dl> : <p>{tr('暂无可用的本机失败记录。未到达本机的请求不会出现在这里。', 'No local failures available. Requests that never reached this PC are not shown.', '暫無可用的本機失敗記錄。未到達本機的要求不會顯示。')}</p>}
        <p>{tr('仅在内存中记录响应码、次数和时间，不记录短信、密钥或请求内容。', 'Only status, count, and time are kept in memory. No messages, keys, or request content are recorded.', '僅在記憶體記錄回應碼、次數和時間，不記錄簡訊、金鑰或要求內容。')}</p>
      </details>
      <section className="sms-settings__pairing" data-settings-target="sms-pairing-actions">
      <h3><KeyRound aria-hidden="true" />{tr('配对管理', 'Manage pairing', '管理配對')}</h3>
      {state?.enabled && !stateError && (
        <SettingsRow label={tr('配对密钥', 'Pairing key', '配對金鑰')}
          hint={tr('复制不会更换密钥，也不会中断现有手机配置。', 'Copying does not rotate the key or interrupt paired phones.', '複製不會更換金鑰，也不會中斷現有手機設定。')}>
          {keyUnavailable ? <span>{tr('无法解封密钥。现有手机仍可使用；如需新密钥，请手动更换。', 'The key could not be unsealed. Existing phones still work; rotate manually if you need a new key.', '無法解封金鑰。現有手機仍可使用；如需新金鑰，請手動更換。')}</span> : (token || state.keyRecoverable) ? <>
          <span className="sms-settings__key">
            <input type={keyVisible ? 'text' : 'password'} value={token || '••••••••'} readOnly autoComplete="off" spellCheck={false}
              aria-label={tr('配对密钥', 'Pairing key', '配對金鑰')}
              onFocus={(event) => { if (keyVisible) event.currentTarget.select() }} />
            <button type="button" className="button button--ghost" disabled={busy} onClick={() => {
              if (keyVisible) { setKeyVisible(false); return }
              void run(async () => { setToken(await acquireKey()); setKeyVisible(true) },
                tr('无法读取受保护的密钥；现有配对未更改。', 'Could not read the protected key. Pairing is unchanged.', '無法讀取受保護的金鑰；現有配對未變更。'))
            }}>
              {keyVisible ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              {keyVisible ? tr('隐藏', 'Hide', '隱藏') : tr('显示', 'Show', '顯示')}
            </button>
          </span>
          <button type="button" className="button" disabled={busy} onClick={() => void run(async () => {
            await window.autologin.clipboard.writeSecret(await acquireKey())
            setKeyCopied(true)
          }, tr('无法复制密钥；现有配对未更改。', 'Could not copy the key. Pairing is unchanged.', '無法複製金鑰；現有配對未變更。'))}>{tr('复制配对密钥', 'Copy pairing key', '複製配對金鑰')}</button>
          {keyCopied && <span role="status">{tr('已复制，30 秒后自动清除剪贴板中的密钥。', 'Copied. The key clears from the clipboard after 30 seconds.', '已複製，30 秒後自動清除剪貼簿中的金鑰。')}</span>}
          </> : <span>{tr('旧版配对只保存校验摘要，无法回读。原手机仍有效；仅在需要取得新密钥时更换。', 'Legacy pairing stores only a digest. Existing phones still work; rotate only if you need a new key.', '舊版配對只儲存校驗摘要，無法回讀。原手機仍有效；僅在需要新金鑰時更換。')}</span>}
        </SettingsRow>
      )}
      {busy && <p className="sms-settings__notice" role="status" aria-busy="true"><LoadingSpinner size={16} />{tr('正在处理…', 'Working…', '正在處理…')}</p>}
      {feedback && <p className="sms-settings__notice is-error" role="alert">{feedback}</p>}
      {confirmedAction && <p className="sms-settings__notice is-warning" role="status">{confirmedAction === 'pair'
        ? tr('更换后旧密钥立即失效，需更新所有手机。正在发送的请求可能被拒绝。', 'The old key is revoked immediately. Update every phone. In-flight requests may be rejected.', '更換後舊金鑰立即失效，需更新所有手機。正在傳送的要求可能遭拒。')
        : tr('关闭会停止监听并清空收件箱，所有已配对手机将无法继续发送。', 'Turning off stops the listener, clears the inbox, and disconnects all paired phones.', '關閉會停止監聽並清空收件匣，所有已配對手機將無法繼續傳送。')}</p>}
      {state && !stateError && (
        <SettingsRow label={tr('手机配对', 'Phone pairing', '手機配對')}>
          {state.enabled && confirmedAction ? (
            <>
              <button type="button" className="button button--danger"
                disabled={busy}
                onClick={() => void run(async () => {
                  if (confirmedAction === 'pair') {
                    setToken(await api.pair())
                    setKeyUnavailable(false)
                  }
                  else {
                    await api.disable()
                    setToken('')
                  }
                  setConfirmedAction(undefined)
                })}>{confirmedAction === 'pair'
                  ? tr('确认更换密钥', 'Replace pairing key', '確認更換金鑰')
                  : tr('确认关闭接收', 'Turn off reception', '確認關閉接收')}</button>
              <button type="button" className="button" disabled={busy} onClick={() => setConfirmedAction(undefined)}>
                {tr('取消', 'Cancel', '取消')}
              </button>
            </>
          ) : (
            <>
              <button type="button" className={state.enabled ? 'button' : 'button button--primary'} disabled={busy} onClick={() => {
                if (state.enabled) setConfirmedAction('pair')
                else void run(async () => {
                  setToken(await api.pair())
                  setKeyUnavailable(false)
                })
              }}>{state.enabled
                ? tr('更换密钥', 'Replace key', '更換金鑰')
                : tr('开启并生成密钥', 'Enable and generate key', '開啟並產生金鑰')}</button>
              {state.enabled && (
                <button type="button" className="button" disabled={busy} onClick={() => setConfirmedAction('disable')}>
                  {tr('关闭接收', 'Disable', '關閉接收')}
                </button>
              )}
            </>
          )}
        </SettingsRow>
      )}
      </section>
    </SettingsDomainCard>
  )
}
