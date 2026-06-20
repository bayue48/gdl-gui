export type TaskStatus = "Pending" | "Running" | "Completed" | "Failed" | "Skipped" | "Cancelled" | "No files";

export type LogLevel = "info" | "warning" | "error" | "debug";

export type CookiesMode = "none" | "file" | "browser";

export type ThemeMode = "light" | "dark" | "system";

export interface DownloadLog {
  id: string;
  taskId: string;
  timestamp: string;
  level: LogLevel;
  stream: "stdout" | "stderr" | "system";
  message: string;
}

export interface AdvancedOptions {
  outputDir: string;
  filenameTemplate: string;
  archivePath: string;
  configPath: string;
  cookiesMode: CookiesMode;
  cookiesValue: string;
  rateLimit: string;
  retries: string;
  proxy: string;
  writeMetadata: boolean;
  skipExisting: boolean;
  verbose: boolean;
  debug: boolean;
  dryRun: boolean;
  extraArgs: string;
}

export interface DownloadTask {
  id: string;
  urls: string[];
  site: string;
  status: TaskStatus;
  profileId?: string;
  outputDir: string;
  commandArgs: string[];
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  progress: number;
  downloadedFiles: number;
  totalFiles?: number;
  skippedFiles?: number;
  errorCount?: number;
  exitCode?: number;
  finalStatusReason?: string;
  logs: DownloadLog[];
  errorMessage?: string;
}

export interface Profile {
  id: string;
  name: string;
  outputDir: string;
  filenameTemplate: string;
  archivePath: string;
  cookiesMode: CookiesMode;
  cookiesValue: string;
  configPath: string;
  rateLimit: string;
  retries: string;
  proxy: string;
  extraArgs: string;
  safeMode: boolean;
  jsonConfig: string;
}

export interface AppSettings {
  galleryDlPath: string;
  defaultOutputDir: string;
  theme: ThemeMode;
  maxConcurrentDownloads: number;
  notificationsEnabled: boolean;
  safeMode: boolean;
  portableMode?: boolean;
}

export interface HistoryItem {
  id: string;
  urls: string[];
  url?: string;
  site: string;
  date: string;
  startedAt?: string;
  finishedAt?: string;
  durationMs?: number;
  status: TaskStatus;
  outputFolder: string;
  filesDownloaded: number;
  skippedFiles?: number;
  errorCount?: number;
  exitCode?: number;
  finalStatusReason?: string;
  commandArgs: string[];
  commandUsed?: string;
}

export interface GalleryDlLogEvent {
  task_id: string;
  stream: "stdout" | "stderr";
  level: LogLevel;
  line: string;
  timestamp: string;
}

export interface GalleryDlStatusEvent {
  task_id: string;
  status: "running" | "completed" | "failed" | "cancelled";
  exit_code?: number;
  message?: string;
  timestamp: string;
}

export const DEFAULT_GALLERY_DL_PATH = "gallery-dl";
export const DEFAULT_DOWNLOAD_ROOT = "E:\\Downloads";
export const DEFAULT_GALLERY_DL_CONFIG_PATH = "";

export const DEFAULT_ADVANCED_OPTIONS: AdvancedOptions = {
  outputDir: DEFAULT_DOWNLOAD_ROOT,
  filenameTemplate: "",
  archivePath: "",
  configPath: DEFAULT_GALLERY_DL_CONFIG_PATH,
  cookiesMode: "none",
  cookiesValue: "",
  rateLimit: "",
  retries: "",
  proxy: "",
  writeMetadata: false,
  skipExisting: true,
  verbose: false,
  debug: false,
  dryRun: false,
  extraArgs: "",
};

export const DEFAULT_SETTINGS: AppSettings = {
  galleryDlPath: DEFAULT_GALLERY_DL_PATH,
  defaultOutputDir: DEFAULT_DOWNLOAD_ROOT,
  theme: "system",
  maxConcurrentDownloads: 2,
  notificationsEnabled: true,
  safeMode: true,
  portableMode: false,
};
