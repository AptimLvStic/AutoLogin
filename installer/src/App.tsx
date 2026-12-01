import { useEffect, useState, Suspense } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow, LogicalSize } from "@tauri-apps/api/window";
import {
  normalizeConfig,
  type InstallerConfig,
  type NormalizedConfig,
  type ThemeName,
} from "./types";
import { useInstaller } from "./useInstaller";
import { resolveTheme } from "./themes";
import rawConfig from "../installer.config.json";

/**
 * 浏览器里直接用 vite 预览时没有 Tauri 环境，用打包进来的配置兜底。
 * installer.config.json 是给 Rust 端读的驼峰写法，这里转成 InstallerConfig 的蛇形字段。
 */
const devFallbackConfig = () => {
  const raw = rawConfig as Record<string, unknown>;
  const texts = raw.texts as Record<string, unknown>;
  const config: InstallerConfig = {
    app_name: raw.appName as string,
    app_display_name: raw.appDisplayName as string,
    app_publisher: raw.appPublisher as string,
    app_version: raw.appVersion as string,
    exe_name: raw.exeName as string,
    app_description: raw.appDescription as string,
    app_identifier: raw.appIdentifier as string,
    theme: raw.theme as ThemeName,
    primary_color: raw.primaryColor as string,
    accent_color: raw.accentColor as string,
    success_color: raw.successColor as string,
    texts: {
      welcome_title: texts.welcomeTitle as string,
      welcome_subtitle: texts.welcomeSubtitle as string,
      install_button: texts.installButton as string,
      license_agreement: texts.licenseAgreement as string,
      progress_frames: texts.progressFrames as InstallerConfig["texts"]["progress_frames"],
      success_title: texts.successTitle as string,
      success_subtitle: texts.successSubtitle as string,
      features: texts.features as InstallerConfig["texts"]["features"],
      launch_button: texts.launchButton as string,
    },
  };
  return normalizeConfig(config);
};

const THEME_DIMENSIONS: Record<ThemeName, { width: number; height: number }> = {
  aurora: { width: 440, height: 510 },
  minimal: { width: 460, height: 560 },
  geist: { width: 480, height: 420 },
  bento: { width: 580, height: 520 },
  coral: { width: 820, height: 540 },
  titanium: { width: 840, height: 560 },
  glass: { width: 640, height: 480 },
  neumorphic: { width: 520, height: 460 },
  synthwave: { width: 640, height: 480 },
  eco: { width: 540, height: 500 },
  plasma: { width: 600, height: 500 },
  hologram: { width: 700, height: 540 },
  liquid: { width: 560, height: 520 },
  gaming: { width: 680, height: 480 },
  hyperspace: { width: 720, height: 500 },
};

export default function App() {
  const [config, setConfig] = useState<NormalizedConfig | null>(null);
  const state = useInstaller(config);

  useEffect(() => {
    (async () => {
      try {
        let normalized: NormalizedConfig;
        try {
          const raw = await invoke<InstallerConfig>("get_app_config");
          normalized = normalizeConfig(raw);
        } catch (invokeError) {
          if (!import.meta.env.DEV) throw invokeError;
          normalized = devFallbackConfig();
        }
        setConfig(normalized);

        const dims =
          THEME_DIMENSIONS[normalized.theme] || THEME_DIMENSIONS.aurora;

        // 浏览器预览没有 Tauri 窗口，忽略即可
        try {
          const appWindow = getCurrentWindow();
          await appWindow.setSize(new LogicalSize(dims.width, dims.height));
          await appWindow.center();
          await appWindow.show();
        } catch {
          /* not running inside Tauri */
        }
      } catch (e) {
        console.error("加载安装器配置失败", e);
      }
    })();
  }, []);

  if (!config) return null;

  const ThemeComponent = resolveTheme(config.theme);
  return (
    <Suspense fallback={null}>
      <ThemeComponent config={config} state={state} />
    </Suspense>
  );
}
