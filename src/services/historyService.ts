import Database from "@tauri-apps/plugin-sql";
import { HistoryItem } from "../types";
import { getAppPaths } from "./appStorageService";

const HISTORY_FALLBACK_KEY = "gdl-gui:history";
let dbPromise: Promise<Database> | null = null;

async function getDb(): Promise<Database> {
  if (!dbPromise) {
    dbPromise = getAppPaths().then((paths) => Database.load(`sqlite:${paths?.history_db || "history.db"}`));
  }

  return dbPromise;
}

function normalizeHistoryItem(item: Partial<HistoryItem> & { url?: string; commandUsed?: string }): HistoryItem {
  const urls = Array.isArray(item.urls) && item.urls.length ? item.urls : item.url ? item.url.split(/\r?\n/).filter(Boolean) : [];
  const startedAt = item.startedAt;
  const finishedAt = item.finishedAt || item.date || new Date().toISOString();
  const durationMs =
    item.durationMs ??
    (startedAt && finishedAt ? Math.max(0, new Date(finishedAt).getTime() - new Date(startedAt).getTime()) : undefined);

  return {
    id: item.id || crypto.randomUUID(),
    urls,
    url: item.url,
    site: item.site || "Unknown",
    date: item.date || finishedAt,
    startedAt,
    finishedAt,
    durationMs,
    status: item.status || "No files",
    outputFolder: item.outputFolder || "",
    filesDownloaded: item.filesDownloaded || 0,
    skippedFiles: item.skippedFiles || 0,
    errorCount: item.errorCount || 0,
    exitCode: item.exitCode,
    finalStatusReason: item.finalStatusReason,
    commandArgs: Array.isArray(item.commandArgs) ? item.commandArgs : [],
    commandUsed: item.commandUsed,
  };
}

export async function initHistoryDb(): Promise<void> {
  try {
    const db = await getDb();
    await db.execute(`
      CREATE TABLE IF NOT EXISTS download_history (
        id TEXT PRIMARY KEY,
        urls TEXT NOT NULL,
        site TEXT NOT NULL,
        date TEXT NOT NULL,
        started_at TEXT,
        finished_at TEXT,
        duration_ms INTEGER,
        status TEXT NOT NULL,
        output_folder TEXT NOT NULL,
        files_downloaded INTEGER NOT NULL,
        skipped_files INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        exit_code INTEGER,
        final_status_reason TEXT,
        command_args TEXT NOT NULL,
        command_used TEXT
      )
    `);
    await db.execute("ALTER TABLE download_history ADD COLUMN skipped_files INTEGER NOT NULL DEFAULT 0").catch(() => undefined);
    await db.execute("ALTER TABLE download_history ADD COLUMN error_count INTEGER NOT NULL DEFAULT 0").catch(() => undefined);
    await db.execute("ALTER TABLE download_history ADD COLUMN exit_code INTEGER").catch(() => undefined);
    await db.execute("ALTER TABLE download_history ADD COLUMN final_status_reason TEXT").catch(() => undefined);
  } catch {
    const existing = localStorage.getItem(HISTORY_FALLBACK_KEY);
    if (!existing) localStorage.setItem(HISTORY_FALLBACK_KEY, "[]");
  }
}

export async function addHistoryItem(item: HistoryItem): Promise<void> {
  const normalized = normalizeHistoryItem(item);

  try {
    const db = await getDb();
    await db.execute(
      `INSERT OR REPLACE INTO download_history
        (id, urls, site, date, started_at, finished_at, duration_ms, status, output_folder, files_downloaded, skipped_files, error_count, exit_code, final_status_reason, command_args, command_used)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)`,
      [
        normalized.id,
        JSON.stringify(normalized.urls),
        normalized.site,
        normalized.date,
        normalized.startedAt || null,
        normalized.finishedAt || null,
        normalized.durationMs || null,
        normalized.status,
        normalized.outputFolder,
        normalized.filesDownloaded,
        normalized.skippedFiles || 0,
        normalized.errorCount || 0,
        normalized.exitCode || null,
        normalized.finalStatusReason || null,
        JSON.stringify(normalized.commandArgs),
        normalized.commandUsed || null,
      ],
    );
  } catch {
    const rows = await listHistoryItems();
    localStorage.setItem(HISTORY_FALLBACK_KEY, JSON.stringify([normalized, ...rows.filter((row) => row.id !== normalized.id)]));
  }
}

export async function listHistoryItems(): Promise<HistoryItem[]> {
  try {
    const db = await getDb();
    const rows = await db.select<
      Array<{
        id: string;
        urls?: string;
        url?: string;
        site?: string;
        date: string;
        started_at?: string;
        finished_at?: string;
        duration_ms?: number;
        status: HistoryItem["status"];
        output_folder: string;
        files_downloaded: number;
        skipped_files?: number;
        error_count?: number;
        exit_code?: number;
        final_status_reason?: string;
        command_args?: string;
        command_used?: string;
      }>
    >("SELECT * FROM download_history ORDER BY date DESC");

    return rows.map((row) =>
      normalizeHistoryItem({
        id: row.id,
        urls: row.urls ? JSON.parse(row.urls) : undefined,
        url: row.url,
        site: row.site,
        date: row.date,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        durationMs: row.duration_ms,
        status: row.status,
        outputFolder: row.output_folder,
        filesDownloaded: row.files_downloaded,
        skippedFiles: row.skipped_files,
        errorCount: row.error_count,
        exitCode: row.exit_code,
        finalStatusReason: row.final_status_reason,
        commandArgs: row.command_args ? JSON.parse(row.command_args) : [],
        commandUsed: row.command_used,
      }),
    );
  } catch {
    try {
      return (JSON.parse(localStorage.getItem(HISTORY_FALLBACK_KEY) || "[]") as HistoryItem[]).map(normalizeHistoryItem);
    } catch {
      return [];
    }
  }
}

export async function deleteHistoryItem(id: string): Promise<void> {
  try {
    const db = await getDb();
    await db.execute("DELETE FROM download_history WHERE id = $1", [id]);
  } catch {
    const rows = await listHistoryItems();
    localStorage.setItem(HISTORY_FALLBACK_KEY, JSON.stringify(rows.filter((row) => row.id !== id)));
  }
}

export async function clearHistory(): Promise<void> {
  try {
    const db = await getDb();
    await db.execute("DELETE FROM download_history");
  } catch {
    localStorage.setItem(HISTORY_FALLBACK_KEY, "[]");
  }
}