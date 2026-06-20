import { DownloadLog, DownloadTask, GalleryDlLogEvent, GalleryDlStatusEvent, TaskStatus } from "../types";
import { readAppJsonArray, writeAppJson } from "./appStorageService";

const QUEUE_FILE = "queue.json";
const QUEUE_KEY = "gdl-gui:queue";

export function loadQueue(): DownloadTask[] {
  try {
    return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]") as DownloadTask[];
  } catch {
    return [];
  }
}

export async function loadQueueFromDisk(): Promise<DownloadTask[]> {
  return readAppJsonArray<DownloadTask>(QUEUE_FILE, loadQueue());
}

export function saveQueue(tasks: DownloadTask[]): void {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(tasks));
  writeAppJson(QUEUE_FILE, tasks).catch(() => undefined);
}

function redactSensitiveText(input: string): string {
  return input.replace(
    /(cookies?|authorization|auth(?:orization)?-?header|token|password|passwd|secret|session)(\s*[:=]\s*|\s+)[^\s]+/gi,
    "$1$2[redacted]",
  );
}

function looksLikeDownloadedFile(line: string): boolean {
  if (/error|warning|skip|already|exists|archive/i.test(line)) return false;

  const trimmed = line.trim();
  const mediaFilePattern =
    /(^|[\\/])[^\\/]+\.(jpg|jpeg|png|gif|webp|bmp|avif|mp4|webm|mov|m4v|mkv|zip|cbz|json)(\s|$)/i;

  return (
    /\b(downloaded|saved|writing|wrote|complete|finished)\b/i.test(trimmed) ||
    /^\[download\]\s+.+/i.test(trimmed) ||
    mediaFilePattern.test(trimmed)
  );
}

function looksSkipped(line: string): boolean {
  return /\b(skip|skipped|exists|existing|already|archive|not modified|up to date|no change)\b/i.test(line) && !/error|failed/i.test(line);
}

function looksError(line: string): boolean {
  return /\b(error|failed|traceback|exception|critical|denied|forbidden|unauthorized)\b/i.test(line);
}

function buildStatusReason(task: DownloadTask, status: TaskStatus, exitCode?: number, message?: string): string {
  if (status === "Completed") return `Downloaded ${task.downloadedFiles} file(s).`;
  if (status === "Skipped") return `Skipped ${task.skippedFiles || 0} file(s) (already exist).`;
  if (status === "No files") return "No new files found.";
  if (status === "Failed") return message || `gallery-dl failed${exitCode !== undefined ? ` (exit code ${exitCode})` : ""}.`;
  if (status === "Cancelled") return "Cancelled by user.";
  if (status === "Running") return "Downloading.";
  return "Waiting to start.";
}

export function appendTaskLog(task: DownloadTask, event: GalleryDlLogEvent): DownloadTask {
  const log: DownloadLog = {
    id: crypto.randomUUID(),
    taskId: event.task_id,
    timestamp: event.timestamp,
    level: event.level,
    stream: event.stream,
    message: redactSensitiveText(event.line),
  };

  const downloadedFiles = looksLikeDownloadedFile(event.line) ? task.downloadedFiles + 1 : task.downloadedFiles;
  const skippedFiles = looksSkipped(event.line) ? (task.skippedFiles || 0) + 1 : task.skippedFiles || 0;
  const errorCount = event.level === "error" || looksError(event.line) ? (task.errorCount || 0) + 1 : task.errorCount || 0;
  const totalFiles = task.totalFiles;
  const progress = totalFiles
    ? Math.round((downloadedFiles / totalFiles) * 100)
    : downloadedFiles > task.downloadedFiles
      ? Math.min(95, Math.max(task.progress, task.progress + 5))
      : task.progress;

  return {
    ...task,
    downloadedFiles,
    skippedFiles,
    errorCount,
    progress,
    logs: [...task.logs, log],
  };
}

export function applyStatusEvent(task: DownloadTask, event: GalleryDlStatusEvent): DownloadTask {
  const mapped: Record<GalleryDlStatusEvent["status"], TaskStatus> = {
    running: "Running",
    completed: "Completed",
    failed: "Failed",
    cancelled: "Cancelled",
  };

  let status = mapped[event.status];

  if (status === "Completed" && task.downloadedFiles === 0) {
    status = (task.skippedFiles || 0) > 0 ? "Skipped" : "No files";
  }

  const finished = status === "Completed" || status === "Failed" || status === "Cancelled" || status === "Skipped" || status === "No files";

  return {
    ...task,
    status,
    startedAt: task.startedAt || (status === "Running" ? event.timestamp : undefined),
    finishedAt: finished ? event.timestamp : task.finishedAt,
    progress: status === "Completed" && task.downloadedFiles > 0 ? 100 : status === "No files" || status === "Skipped" ? 0 : task.progress,
    exitCode: event.exit_code,
    finalStatusReason: buildStatusReason(task, status, event.exit_code, event.message),
    errorMessage: status === "Failed" ? event.message || `gallery-dl exited with code ${event.exit_code ?? "unknown"}` : undefined,
  };
}

export function removeTasks(tasks: DownloadTask[], ids: string[]): DownloadTask[] {
  const idSet = new Set(ids);
  return tasks.filter((task) => !idSet.has(task.id));
}

export function retryFailed(tasks: DownloadTask[]): DownloadTask[] {
  return tasks.map((task) =>
    task.status === "Failed"
      ? {
          ...task,
          status: "Pending",
          progress: 0,
          startedAt: undefined,
          finishedAt: undefined,
          skippedFiles: 0,
          errorCount: 0,
          exitCode: undefined,
          finalStatusReason: undefined,
          errorMessage: undefined,
        }
      : task,
  );
}