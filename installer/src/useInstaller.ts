import { useEffect, useState, useCallback, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  InstallerState,
  InstallOptions,
  NormalizedConfig,
} from "./types";

/** 浏览器（vite 预览）里没有 Tauri 注入，取窗口要兜底。 */
const currentWindow = () => {
  try {
    return getCurrentWebviewWindow();
  } catch {
    return null;
  }
};

/**
 * 主题无关的安装器状态管理：步骤切换、路径选择、进度订阅、启动应用。
 * 所有主题共用这一份逻辑，主题只负责 UI 呈现。
 */
export function useInstaller(config: NormalizedConfig | null): InstallerState {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [progress, setProgress] = useState(0);
  const [operation, setOperation] = useState<"install" | "update" | "uninstall">("install");
  const operationRef = useRef(operation);
  operationRef.current = operation;
  const updateStarted = useRef(false);
  useEffect(() => { invoke<"install" | "update" | "uninstall">("get_operation").then(setOperation).catch(() => {}); }, []);
  const [statusText, setStatusText] = useState("");
  const [error, setError] = useState("");
  const running = useRef(false);
  const [installPath, setInstallPath] = useState("");
  // 欢迎页上的两个勾选项：默认都勾上，和以前的安装行为一致。
  const [options, setOptions] = useState<InstallOptions>({
    desktopShortcut: true,
    startMenuShortcut: true,
  });

  // 默认安装路径（来自 Rust）
  useEffect(() => {
    if (!config) return;
    (async () => {
      try {
        const dir = await invoke<string>("default_install_dir");
        setInstallPath(dir);
      } catch (e) {
        console.error("default_install_dir 失败", e);
      }
    })();
  }, [config]);

  // 进度事件订阅
  useEffect(() => {
    let unlisten: Promise<() => void> | null = null;
    try {
      unlisten = listen<number>("install-progress", (event) => {
        setProgress(event.payload);
        if (event.payload === 100) {
          setTimeout(() => {
            setStep(3);
            if (operationRef.current === "update") {
              void invoke("launch_app").then(() => currentWindow()?.close()).catch(e => setError(String(e)));
            }
          }, 600);
        }
      });
    } catch {
      // 浏览器预览里没有 Tauri 事件总线
      return;
    }
    return () => {
      unlisten?.then((f) => f()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    const subscriptions = [
      listen<string>("install-log", event => setStatusText(event.payload)),
      listen<string>("install-error", event => {
        running.current = false;
        setError(event.payload);
      }),
    ];
    return () => { subscriptions.forEach(p => p.then(unlisten => unlisten()).catch(() => {})); };
  }, []);

  // 仅开发预览用：浏览器里没有 Rust 端，手动驱动步骤/进度截图
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    (window as unknown as Record<string, unknown>).__installerDemo = {
      setStep,
      setProgress,
      setOperation,
      setStatusText,
      setError,
    };
  }, []);

  const selectPath = useCallback(async () => {
    if (!config) return;
    if (step !== 1) return;
    const folder = config.appName || "App";
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: installPath,
      });
      if (!selected) return;
      const chosen = selected as string;
      const sep = chosen.includes("\\") ? "\\" : "/";
      const segs = chosen.split(/[\\/]/).filter(Boolean);
      const last = segs[segs.length - 1] ?? "";
      if (last.toLowerCase() === folder.toLowerCase()) {
        setInstallPath(chosen);
        return;
      }
      try {
        const [exists, isEmpty] = await invoke<[boolean, boolean]>(
          "check_dir_status",
          { path: chosen },
        );
        setInstallPath(
          exists && isEmpty
            ? chosen
            : chosen.replace(/[\\/]+$/, "") + sep + folder,
        );
      } catch {
        setInstallPath(chosen.replace(/[\\/]+$/, "") + sep + folder);
      }
    } catch (err) {
      console.error("对话框启动失败", err);
    }
  }, [config, step, installPath]);

  const setOption = useCallback(
    (key: keyof InstallOptions, value: boolean) => {
      setOptions((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const startInstall = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    setError("");
    setProgress(0);
    setStatusText(operation === "uninstall" ? "正在卸载 AutoLogin…" : "正在检查旧版本…");
    setStep(2);
    try {
      if (operation === "uninstall") {
        await invoke("run_uninstallation");
      } else {
        await invoke("run_installation", {
          path: installPath,
          desktopShortcut: options.desktopShortcut,
          startMenuShortcut: options.startMenuShortcut,
        });
      }
    } catch (e) {
      running.current = false;
      setError(String(e));
    }
  }, [installPath, options, operation]);

  useEffect(() => {
    if (operation === "update" && installPath && !updateStarted.current) {
      updateStarted.current = true;
      void startInstall();
    }
  }, [operation, installPath, startInstall]);

  const launch = useCallback(async () => {
    try {
      await invoke("launch_app");
    } catch (e) {
      console.error(e);
    }
    setTimeout(() => {
      currentWindow()?.close();
    }, 400);
  }, []);

  const close = useCallback(async () => {
    await currentWindow()?.close();
  }, []);

  return {
    step,
    operation,
    progress,
    statusText,
    error,
    retry: () => { setError(""); setStep(1); },
    installPath,
    setInstallPath,
    options,
    setOption,
    selectPath,
    startInstall,
    launch,
    close,
  };
}
