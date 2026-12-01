import { useState } from "react";
import type { ThemeProps } from "../../types";
import logo from "../../assets/icon.png";
import privacyNotice from "../../assets/privacy.md?raw";
import "./minimal.css";

/**
 * Minimal 主题 —— 干净、克制、品牌中性。
 * 适合做企业级应用、内部工具的安装器。
 */
export default function MinimalTheme({ config, state }: ThemeProps) {
  const { step, progress, installPath } = state;
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const { primaryColor, successColor, texts } = config;

  const getStatusText = () => {
    // progressFrames 是「到达该百分比时显示什么」，按顺序取第一个够用的档位
    for (const frame of texts.progressFrames) {
      if (progress <= frame.limit) return frame.text;
    }
    return texts.progressFrames[texts.progressFrames.length - 1]?.text ?? "";
  };

  const cssVars: React.CSSProperties = {
    // @ts-expect-error -- CSS 自定义属性
    "--theme-primary": primaryColor,
    "--theme-success": successColor,
  };

  return (
    <div
      className="w-screen h-screen flex justify-center items-center minimal-root"
      style={cssVars}
    >
      <div className="minimal-card glass-draggable" data-step={step}>
        {/* 头部 */}
        <header data-tauri-drag-region>
          <div className="minimal-brand" data-tauri-drag-region>
            <img src={logo} alt="" />
            <span>{config.appDisplayName}</span>
          </div>
          <button className="minimal-close" onClick={state.close} aria-label="close">
            ×
          </button>
        </header>

        {/* 进度条贯穿三步 */}
        <div className="minimal-progress-track">
          <div
            className="minimal-progress-fill"
            style={{
              width:
                step === 1 ? "0%" : step === 2 ? `${progress}%` : "100%",
            }}
          />
        </div>

        <main>
          {step === 1 && (
            <div className="minimal-step minimal-step-1">
              <div className="minimal-hero">
                <img src={logo} alt="" />
              </div>
              <h1>{texts.welcomeTitle}</h1>
              <p className="minimal-sub">{texts.welcomeSubtitle}</p>

              {texts.features.length > 0 && (
                <ul className="minimal-features minimal-features--welcome">
                  {texts.features.map((f) => (
                    <li key={f.label} style={{ ["--chip" as any]: f.color }}>
                      {f.label}
                    </li>
                  ))}
                </ul>
              )}

              <label className="minimal-path">
                <span className="minimal-path-label">安装位置</span>
                <button
                  className="minimal-path-input"
                  onClick={state.selectPath}
                  title={installPath}
                >
                  <span>{installPath}</span>
                  <span className="minimal-path-pick">选择…</span>
                </button>
              </label>

              <div className="minimal-meta">
                <span>版本 {config.appVersion}</span>
              </div>

              {/* 两个勾选项：勾了才建对应的快捷方式（对应 Rust 端 desktopShortcut / startMenuShortcut） */}
              <div className="minimal-options" role="group" aria-label="安装选项">
                {(
                  [
                    { key: "desktopShortcut", label: "桌面快捷方式" },
                    { key: "startMenuShortcut", label: "开始菜单" },
                  ] as const
                ).map((item) => {
                  const on = state.options[item.key];
                  return (
                    <label
                      key={item.key}
                      className={"minimal-option" + (on ? " is-on" : "")}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(event) =>
                          state.setOption(item.key, event.target.checked)
                        }
                      />
                      <span className="minimal-option__box" aria-hidden="true">
                        {on ? (
                          <svg viewBox="0 0 12 12" width="10" height="10">
                            <path
                              d="M2.4 6.3 L4.9 8.7 L9.6 3.6"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                          </svg>
                        ) : null}
                      </span>
                      <span className="minimal-option__label">{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="minimal-step minimal-step-2">
              <div className="minimal-progress-ring">
                <div className="minimal-spinner" aria-hidden />
                <span className="minimal-percent">{progress}%</span>
              </div>
              <div className="minimal-status">{getStatusText()}</div>
              {installPath && (
                <div className="minimal-target" title={installPath}>
                  {installPath}
                </div>
              )}
              <p className="minimal-hint">安装期间请不要关闭这个窗口</p>
            </div>
          )}

          {step === 3 && (
            <div className="minimal-step minimal-step-3">
              <div className="minimal-check">
                <svg viewBox="0 0 52 52" width="56" height="56">
                  <circle
                    cx="26"
                    cy="26"
                    r="23"
                    fill="none"
                    stroke={successColor}
                    strokeWidth="2"
                    className="minimal-check-circle"
                  />
                  <path
                    d="M14 27 L23 36 L39 18"
                    fill="none"
                    stroke={successColor}
                    strokeWidth="3"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    className="minimal-check-tick"
                  />
                </svg>
              </div>
              <h2>{texts.successTitle}</h2>
              <p className="minimal-sub">{texts.successSubtitle}</p>

              {texts.features.length > 0 && (
                <ul className="minimal-features">
                  {texts.features.map((f) => (
                    <li key={f.label} style={{ ["--chip" as any]: f.color }}>
                      {f.label}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </main>

        <footer>
          {step === 1 && (
            <>
              <button className="minimal-btn minimal-btn-primary" onClick={state.startInstall}>
                {texts.installButton}
              </button>
              <button
                type="button"
                className="minimal-license"
                onClick={() => setPrivacyOpen(true)}
              >
                {texts.licenseAgreement}
              </button>
            </>
          )}
          {step === 3 && (
            <button className="minimal-btn minimal-btn-success" onClick={state.launch}>
              {texts.launchButton}
            </button>
          )}
        </footer>

        {privacyOpen && (
          <div
            className="minimal-sheet-backdrop"
            role="presentation"
            onClick={() => setPrivacyOpen(false)}
          >
            <div
              className="minimal-sheet"
              role="dialog"
              aria-modal="true"
              aria-label="隐私说明"
              onClick={(event) => event.stopPropagation()}
            >
              <header>
                <span>隐私说明</span>
                <button
                  type="button"
                  className="minimal-close"
                  aria-label="close"
                  onClick={() => setPrivacyOpen(false)}
                >
                  ×
                </button>
              </header>
              <div className="minimal-sheet-body">{privacyNotice}</div>
              <footer>
                <button
                  type="button"
                  className="minimal-btn minimal-btn-primary"
                  onClick={() => setPrivacyOpen(false)}
                >
                  我知道了
                </button>
              </footer>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
