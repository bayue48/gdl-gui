import { invoke } from "@tauri-apps/api/core";

export interface AppPaths {
  data_dir: string;
  settings_file: string;
  profiles_file: string;
  queue_file: string;
  history_db: string;
  portable: boolean;
}

let appPathsPromise: Promise<AppPaths | null> | null = null;

export function isTauriRuntime(): boolean {
  return "__TAURI_INTERNALS__" in window;
}

export async function getAppPaths(): Promise<AppPaths | null> {
  if (!isTauriRuntime()) return null;

  if (!appPathsPromise) {
    appPathsPromise = invoke<AppPaths>("get_app_paths").catch(() => null);
  }

  return appPathsPromise;
}

export async function readAppJson<T>(fileName: string, fallback: T): Promise<T> {
  if (!isTauriRuntime()) return fallback;

  try {
    const raw = await invoke<string | null>("read_app_file", { fileName });
    return raw ? ({ ...fallback, ...JSON.parse(raw) } as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function readAppJsonArray<T>(fileName: string, fallback: T[]): Promise<T[]> {
  if (!isTauriRuntime()) return fallback;

  try {
    const raw = await invoke<string | null>("read_app_file", { fileName });
    return raw ? (JSON.parse(raw) as T[]) : fallback;
  } catch {
    return fallback;
  }
}

export async function writeAppJson(fileName: string, value: unknown): Promise<void> {
  if (!isTauriRuntime()) return;

  await invoke("write_app_file", {
    fileName,
    content: JSON.stringify(value, null, 2),
  });
}