import { AppSettings, DEFAULT_GALLERY_DL_CONFIG_PATH, DEFAULT_SETTINGS } from "../types";
import { readAppJson, writeAppJson } from "./appStorageService";

const SETTINGS_FILE = "settings.json";
const SETTINGS_KEY = "gdl-gui:settings";
const OLD_DOWNLOAD_ROOTS = new Set(["downloads", "E:\\Download", "E:\\Download\\gallery-dl", "E:\\Downloads\\gallery-dl"]);

function migrateOutputDir(path?: string): string {
  return path && !OLD_DOWNLOAD_ROOTS.has(path) ? path : DEFAULT_SETTINGS.defaultOutputDir;
}

function normalizeSettings(settings: AppSettings): AppSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...settings,
    defaultOutputDir: migrateOutputDir(settings.defaultOutputDir),
    galleryDlPath: settings.galleryDlPath || DEFAULT_SETTINGS.galleryDlPath,
  };
}

export function loadSettings(): AppSettings {
  const raw = localStorage.getItem(SETTINGS_KEY);
  if (!raw) return DEFAULT_SETTINGS;

  try {
    return normalizeSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(raw) } as AppSettings);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function loadSettingsFromDisk(): Promise<AppSettings> {
  const settings = await readAppJson<AppSettings>(SETTINGS_FILE, loadSettings());
  return normalizeSettings(settings);
}

export function getDefaultConfigPath(): string {
  return DEFAULT_GALLERY_DL_CONFIG_PATH;
}

export function saveSettings(settings: AppSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  writeAppJson(SETTINGS_FILE, settings).catch(() => undefined);
}

export function applyTheme(theme: AppSettings["theme"]): void {
  const root = document.documentElement;
  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  const shouldUseDark = theme === "dark" || (theme === "system" && prefersDark);

  root.classList.toggle("dark", shouldUseDark);
}