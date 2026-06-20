import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Clipboard,
  Copy,
  Download,
  Eye,
  FolderOpen,
  History,
  Home,
  ListChecks,
  Loader2,
  Moon,
  Play,
  RotateCcw,
  Search,
  Save,
  Settings,
  Shield,
  Square,
  Terminal,
  Trash2,
  Upload,
  UserCog,
} from "lucide-react";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { writeTextFile } from "@tauri-apps/plugin-fs";
import {
  AdvancedOptions,
  AppSettings,
  DEFAULT_ADVANCED_OPTIONS,
  DownloadTask,
  HistoryItem,
  Profile,
} from "./types";
import {
  buildCommandArgs,
  cancelGalleryDl,
  checkGalleryDl,
  createTask,
  getDisplayCommand,
  listenToGalleryDlEvents,
  startGalleryDl,
} from "./services/galleryDlService";
import { getAppPaths, AppPaths } from "./services/appStorageService";
import { applyStatusEvent, appendTaskLog, loadQueue, loadQueueFromDisk, removeTasks, retryFailed, saveQueue } from "./services/queueService";
import {
  createProfile,
  exportProfiles,
  importProfiles,
  loadProfiles,
  loadProfilesFromDisk,
  saveProfiles,
  validateProfileJson,
} from "./services/profileService";
import { applyTheme, loadSettings, loadSettingsFromDisk, saveSettings } from "./services/settingsService";
import { addHistoryItem, clearHistory, deleteHistoryItem, initHistoryDb, listHistoryItems } from "./services/historyService";
import "./App.css";

type Screen = "dashboard" | "queue" | "profiles" | "history" | "logs" | "settings";

const navItems: Array<{ id: Screen; label: string; icon: typeof Home }> = [
  { id: "dashboard", label: "Dashboard", icon: Home },
  { id: "queue", label: "Queue", icon: ListChecks },
  { id: "profiles", label: "Profiles", icon: UserCog },
  { id: "history", label: "History", icon: History },
  { id: "logs", label: "Logs", icon: Terminal },
  { id: "settings", label: "Settings", icon: Settings },
];

const statusTone: Record<DownloadTask["status"], string> = {
  Pending: "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  Running: "bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-200",
  Completed: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200",
  Failed: "bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-200",
  Skipped: "bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-200",
  Cancelled: "bg-zinc-200 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200",
  "No files": "bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-200",
};

function parseUrls(input: string): string[] {
  return input
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function fieldClass() {
  return "w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm outline-none transition focus:border-blue-400 focus:ring-4 focus:ring-blue-100 dark:border-slate-800 dark:bg-slate-950 dark:focus:ring-blue-950";
}

function Button({
  children,
  onClick,
  variant = "primary",
  disabled = false,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "danger" | "ghost";
  disabled?: boolean;
}) {
  const variants = {
    primary: "bg-blue-600 text-white hover:bg-blue-700 disabled:bg-blue-300",
    secondary: "bg-slate-900 text-white hover:bg-slate-700 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200",
    danger: "bg-rose-600 text-white hover:bg-rose-700 disabled:bg-rose-300",
    ghost: "bg-transparent text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800",
  };

  return (
    <button
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition focus:outline-none focus:ring-4 focus:ring-blue-100 disabled:cursor-not-allowed disabled:opacity-45 dark:focus:ring-blue-950 ${variants[variant]}`}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      {children}
    </button>
  );
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <section className={`rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900 ${className}`}>{children}</section>;
}

function Badge({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${className}`}>{children}</span>;
}

function formatDate(value?: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat(undefined, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatDuration(start?: string, end?: string, durationMs?: number) {
  const ms = durationMs ?? (start && end ? new Date(end).getTime() - new Date(start).getTime() : undefined);
  if (!ms || ms < 0) return "—";
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours) return `${hours}h ${minutes % 60}m`;
  if (minutes) return `${minutes}m ${seconds % 60}s`;
  return `${seconds}s`;
}

function redactSensitiveText(input: string) {
  return input.replace(
    /(cookies?|authorization|auth(?:orization)?-?header|token|password|passwd|secret|session)(\s*[:=]\s*|\s+)[^\s]+/gi,
    "$1$2[redacted]",
  );
}

function readableCommand(path: string, args: string[]) {
  return redactSensitiveText(getDisplayCommand(path, args));
}

function taskCanStart(status: DownloadTask["status"]) {
  return ["Pending", "Failed", "Cancelled", "No files", "Skipped"].includes(status);
}

function taskCanCancel(status: DownloadTask["status"]) {
  return status === "Running";
}

function shortPathName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() || path || "Not set";
}

function joinPath(...parts: string[]) {
  return parts
    .filter(Boolean)
    .map((part, index) => (index === 0 ? part.replace(/[\\/]+$/, "") : part.replace(/^[\\/]+|[\\/]+$/g, "")))
    .join("\\");
}

function inferDownloadedFolder(task: DownloadTask | HistoryItem, fallbackRoot: string) {
  const root = "outputDir" in task ? task.outputDir : task.outputFolder;
  const base = root || fallbackRoot;
  const url = task.urls[0] || ("url" in task ? task.url : "") || "";

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const parts = parsed.pathname.split("/").filter(Boolean);
    const username = parts[0];

    if ((host === "x.com" || host === "twitter.com" || host.endsWith(".twitter.com")) && username) {
      const galleryRoot = /[\\/]gallery-dl$/i.test(base) ? base : joinPath(base, "gallery-dl");
      return joinPath(galleryRoot, "twitter", username);
    }
  } catch {
    return base;
  }

  return base;
}

function statusReason(task: DownloadTask | HistoryItem) {
  if (task.finalStatusReason) return task.finalStatusReason;
  if (task.status === "No files") return "No new files found.";
  if (task.status === "Skipped") return "Skipped. Files exist, archive matched, or no new items found.";
  if (task.status === "Failed") return "Download failed. Check Logs and retry.";
  if (task.status === "Cancelled") return "Cancelled by user.";
  if (task.status === "Completed") return "Download complete.";
  return task.status;
}

export default function App() {
  const [screen, setScreen] = useState<Screen>("dashboard");
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [profiles, setProfiles] = useState<Profile[]>(() => loadProfiles());
  const [tasks, setTasks] = useState<DownloadTask[]>(() => loadQueue());
  const [historyItems, setHistoryItems] = useState<HistoryItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [urlInput, setUrlInput] = useState("");
  const [quickUrl, setQuickUrl] = useState("");
  const [selectedProfileId, setSelectedProfileId] = useState("default");
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advanced, setAdvanced] = useState<AdvancedOptions>(DEFAULT_ADVANCED_OPTIONS);
  const [version, setVersion] = useState("");
  const [healthState, setHealthState] = useState<"idle" | "success" | "failed">("idle");
  const [lastHealthCheck, setLastHealthCheck] = useState("");
  const [notice, setNotice] = useState("");
  const [toast, setToast] = useState("");
  const [logQuery, setLogQuery] = useState("");
  const [logLevel, setLogLevel] = useState("all");
  const [logTaskId, setLogTaskId] = useState("all");
  const [autoScrollLogs, setAutoScrollLogs] = useState(true);
  const [historyFilter, setHistoryFilter] = useState<"All" | "Completed" | "Failed" | "No files">("All");
  const [historyQuery, setHistoryQuery] = useState("");
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [profileImport, setProfileImport] = useState("");
  const [configError, setConfigError] = useState<string | null>(null);
  const [profileDirty, setProfileDirty] = useState(false);
  const [appPaths, setAppPaths] = useState<AppPaths | null>(null);
  const startingTaskIds = useRef(new Set<string>());

  const selectedProfile = profiles.find((profile) => profile.id === selectedProfileId) || profiles[0];
  const selectedTask = tasks.find((task) => task.id === selectedTaskId) || null;
  const allLogs = tasks.flatMap((task) => task.logs.map((log) => ({ ...log, url: task.urls[0] || task.id, site: task.site })));
  const errorLogs = allLogs.filter((log) => log.level === "error");
  const filteredLogs = allLogs
    .filter((log) => {
      const matchesLevel = logLevel === "all" || log.level === logLevel;
      const matchesTask = logTaskId === "all" || log.taskId === logTaskId;
      const matchesSearch = !logQuery || `${log.message} ${log.url} ${log.site}`.toLowerCase().includes(logQuery.toLowerCase());
      return matchesLevel && matchesTask && matchesSearch;
    })
    .slice()
    .reverse();

  const queueSummary = useMemo(
    () => ({
      Pending: tasks.filter((task) => task.status === "Pending").length,
      Running: tasks.filter((task) => task.status === "Running").length,
      Completed: tasks.filter((task) => task.status === "Completed").length,
      Failed: tasks.filter((task) => task.status === "Failed").length,
      files: tasks.reduce((sum, task) => sum + task.downloadedFiles, 0),
    }),
    [tasks],
  );

  const filteredHistory = useMemo(
    () =>
      historyItems.filter((item) => {
        const matchesFilter = historyFilter === "All" || item.status === historyFilter;
        const text = `${item.urls.join(" ")} ${item.url || ""} ${item.site} ${item.outputFolder}`.toLowerCase();
        return matchesFilter && (!historyQuery || text.includes(historyQuery.toLowerCase()));
      }),
    [historyFilter, historyItems, historyQuery],
  );

  const generatedArgs = useMemo(() => {
    try {
      const urls = parseUrls(urlInput || quickUrl);
      return urls.length ? buildCommandArgs(urls, advanced, selectedProfile) : [];
    } catch {
      return [];
    }
  }, [advanced, quickUrl, selectedProfile, urlInput]);

  useEffect(() => {
    getAppPaths().then((paths) => {
      if (paths) {
        setAppPaths(paths);
        setSettings((current) => ({ ...current, portableMode: paths.portable }));
      }
    });

    loadSettingsFromDisk().then(setSettings);
    loadProfilesFromDisk().then(setProfiles);
    loadQueueFromDisk().then(setTasks);
  }, []);

  useEffect(() => {
    applyTheme(settings.theme);
    saveSettings(settings);
  }, [settings]);

  useEffect(() => {
    saveProfiles(profiles);
  }, [profiles]);

  useEffect(() => {
    saveQueue(tasks);
  }, [tasks]);

  useEffect(() => {
    initHistoryDb().then(() => listHistoryItems().then(setHistoryItems));
  }, []);

  useEffect(() => {
    let disposed = false;
    let cleanup = () => {};

    listenToGalleryDlEvents({
      onLog: (event) => {
        if (disposed) return;
        setTasks((current) =>
          current.map((task) => (task.id === event.task_id ? appendTaskLog(task, event) : task)),
        );
      },
      onStatus: (event) => {
        if (disposed) return;
        setTasks((current) =>
          current.map((task) => {
            if (task.id !== event.task_id) return task;

            const updated = applyStatusEvent(task, event);
            if (["Completed", "Failed", "Cancelled", "Skipped", "No files"].includes(updated.status)) {
              const item: HistoryItem = {
                id: updated.id,
                urls: updated.urls,
                url: updated.urls[0],
                site: updated.site,
                date: event.timestamp,
                startedAt: updated.startedAt,
                finishedAt: updated.finishedAt || event.timestamp,
                durationMs:
                  updated.startedAt ? Math.max(0, new Date(event.timestamp).getTime() - new Date(updated.startedAt).getTime()) : undefined,
                status: updated.status,
                outputFolder: updated.outputDir,
                filesDownloaded: updated.downloadedFiles,
                skippedFiles: updated.skippedFiles,
                errorCount: updated.errorCount,
                exitCode: updated.exitCode,
                finalStatusReason: updated.finalStatusReason,
                commandArgs: updated.commandArgs,
                commandUsed: readableCommand(settings.galleryDlPath, updated.commandArgs),
              };
              addHistoryItem(item).then(() => listHistoryItems().then(setHistoryItems));
            }

            return updated;
          }),
        );
      },
    }).then((fn) => {
      cleanup = fn;
    });

    return () => {
      disposed = true;
      cleanup();
    };
  }, [settings.galleryDlPath]);

  function hasActiveDownload(items = tasks) {
    return items.some((task) => task.status === "Running" || startingTaskIds.current.has(task.id));
  }

  async function addToQueue(input = urlInput) {
    const urls = parseUrls(input);
    if (!urls.length) {
      setNotice("Add at least one URL.");
      return;
    }

    if (advanced.cookiesMode === "browser") {
      setNotice("Browser cookies can expose sensitive login data. Use only when allowed by site rules.");
    }

    try {
      const args = buildCommandArgs(urls, advanced, selectedProfile);
      const task = createTask(urls, args, advanced.outputDir || selectedProfile?.outputDir || settings.defaultOutputDir, selectedProfile?.id);
      setTasks((current) => [task, ...current]);
      setUrlInput("");
      setQuickUrl("");
      setNotice(hasActiveDownload() ? `Added ${urls.length} URL(s) to queue.` : `Downloading ${urls.length} URL(s).`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not add task.");
    }
  }

  async function startTask(task: DownloadTask) {
    if (hasActiveDownload() && !startingTaskIds.current.has(task.id)) {
      setTasks((current) => current.map((item) => (item.id === task.id && taskCanStart(item.status) ? { ...item, status: "Pending" } : item)));
      setNotice("Download is running. Added to queue.");
      return;
    }

    try {
      startingTaskIds.current.add(task.id);
      await startGalleryDl(settings.galleryDlPath, task.commandArgs, task.id, task.outputDir || settings.defaultOutputDir);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
      setTasks((current) =>
        current.map((item) =>
          item.id === task.id
            ? { ...item, status: "Failed", errorMessage: error instanceof Error ? error.message : String(error) }
            : item,
        ),
      );
    } finally {
      window.setTimeout(() => startingTaskIds.current.delete(task.id), 500);
    }
  }

  async function startSelected() {
    const runnable = tasks.filter((task) => selectedIds.includes(task.id) && taskCanStart(task.status));
    const runnableIds = new Set(runnable.map((task) => task.id));
    if (!runnableIds.size) return;

    setTasks((current) =>
      current.map((task) =>
        runnableIds.has(task.id) && task.status !== "Pending" ? { ...task, status: "Pending", progress: 0 } : task,
      ),
    );

    if (!hasActiveDownload()) {
      await startTask(runnable[runnable.length - 1]);
    }

    setNotice(hasActiveDownload() ? "Download is running. Added selected task(s) to queue." : "Downloading selected task(s).");
  }

  async function cancelSelected() {
    for (const id of selectedIds) {
      await cancelGalleryDl(id).catch(() => undefined);
    }
  }

  async function autoDetectGalleryDl() {
    setSettings((current) => ({ ...current, galleryDlPath: "gallery-dl" }));
    setNotice("Using PATH lookup for gallery-dl.");
  }

  async function checkVersion() {
    try {
      const detected = await checkGalleryDl(settings.galleryDlPath);
      setVersion(detected || "gallery-dl detected");
      setHealthState("success");
      setLastHealthCheck(new Date().toISOString());
      setNotice("gallery-dl executable works.");
    } catch (error) {
      setVersion(error instanceof Error ? error.message : String(error));
      setHealthState("failed");
      setLastHealthCheck(new Date().toISOString());
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  function showToast(message: string) {
    setToast(message);
    window.setTimeout(() => setToast(""), 2400);
  }

  async function copyToClipboard(text: string, message = "Copied to clipboard.") {
    try {
      await navigator.clipboard.writeText(text);
      showToast(message);
    } catch {
      setNotice("Could not copy to clipboard.");
    }
  }

  function copyCommand(task?: DownloadTask) {
    const command = task
      ? readableCommand(settings.galleryDlPath, task.commandArgs)
      : readableCommand(settings.galleryDlPath, generatedArgs);

    copyToClipboard(command, "Command copied with sensitive values redacted.");
  }

  function updateAdvanced<K extends keyof AdvancedOptions>(key: K, value: AdvancedOptions[K]) {
    setAdvanced((current) => ({ ...current, [key]: value }));
  }

  async function importUrlsFromTxt(file?: File) {
    if (!file) return;

    if (!file.name.toLowerCase().endsWith(".txt")) {
      setNotice("Only .txt URL lists are supported.");
      return;
    }

    const text = await file.text();
    const urls = parseUrls(text);
    if (!urls.length) {
      setNotice("No URLs found in text file.");
      return;
    }

    setUrlInput((current) => [current.trim(), urls.join("\n")].filter(Boolean).join("\n"));
    setNotice(`Imported ${urls.length} URL(s) from ${file.name}.`);
  }

  async function browsePath(folder: boolean, onPick: (path: string) => void) {
    const selected = await openDialog({ directory: folder, multiple: false });
    if (typeof selected === "string") onPick(selected);
  }

  async function openFolder(path?: string) {
    if (!path) {
      setNotice("No folder path available.");
      return;
    }

    if (!("__TAURI_INTERNALS__" in window)) {
      setNotice("Folder opening only works in the Tauri desktop app. Run `bun run dev`, not `bun run web:dev` or Vite in a browser.");
      return;
    }

    try {
      await invoke("open_folder_path", { path });
      setNotice(`Opened folder: ${path}`);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }

  function retryHistoryItem(item: HistoryItem) {
    const urls = item.urls.length ? item.urls : item.url ? [item.url] : [];
    if (!urls.length) return;
    const outputDir = item.outputFolder || settings.defaultOutputDir;
    const task = createTask(urls, item.commandArgs.length ? item.commandArgs : urls, outputDir);
    setTasks((current) => [{ ...task, site: item.site }, ...current]);
    setScreen("queue");
    setNotice("History item added back to queue.");
  }

  function toggleSelectAllQueue() {
    setSelectedIds((current) => (current.length === tasks.length ? [] : tasks.map((task) => task.id)));
  }

  function updateProfile<K extends keyof Profile>(key: K, value: Profile[K]) {
    if (!selectedProfile) return;
    setProfileDirty(true);
    setProfiles((current) => current.map((profile) => (profile.id === selectedProfile.id ? { ...profile, [key]: value } : profile)));
  }

  function duplicateSelectedProfile() {
    if (!selectedProfile) return;
    const clone = { ...selectedProfile, id: crypto.randomUUID(), name: `${selectedProfile.name} copy` };
    setProfiles((current) => [clone, ...current]);
    setSelectedProfileId(clone.id);
    setProfileDirty(false);
    setNotice("Profile duplicated.");
  }

  function resetSelectedProfile() {
    if (!selectedProfile) return;
    const reset = createProfile(selectedProfile.name);
    setProfiles((current) => current.map((profile) => (profile.id === selectedProfile.id ? { ...reset, id: selectedProfile.id } : profile)));
    setProfileDirty(true);
    setNotice("Profile reset to default values.");
  }

  function saveSelectedProfile() {
    saveProfiles(profiles);
    setProfileDirty(false);
    setNotice("Profile saved.");
  }

  function deleteSelectedProfile() {
    if (!selectedProfile || profiles.length <= 1) {
      setNotice("Keep at least one profile.");
      return;
    }

    setProfiles((current) => current.filter((profile) => profile.id !== selectedProfile.id));
    setSelectedProfileId(profiles.find((profile) => profile.id !== selectedProfile.id)?.id || "default");
    setNotice(`Deleted profile: ${selectedProfile.name}`);
  }

  useEffect(() => {
    if (hasActiveDownload(tasks)) return;

    const nextTask = tasks.slice().reverse().find((task) => task.status === "Pending" && !startingTaskIds.current.has(task.id));
    if (!nextTask) return;

    startingTaskIds.current.add(nextTask.id);
    startGalleryDl(settings.galleryDlPath, nextTask.commandArgs, nextTask.id, nextTask.outputDir || settings.defaultOutputDir)
      .catch((error) => {
        setNotice(error instanceof Error ? error.message : String(error));
        setTasks((current) =>
          current.map((item) =>
            item.id === nextTask.id
              ? { ...item, status: "Failed", errorMessage: error instanceof Error ? error.message : String(error) }
              : item,
          ),
        );
      })
      .finally(() => {
        window.setTimeout(() => startingTaskIds.current.delete(nextTask.id), 500);
      });
  }, [tasks, settings.defaultOutputDir, settings.galleryDlPath]);

  function renderAdvancedOptions() {
    return (
      <Card>
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold">Advanced Options</h2>
            <p className="text-sm text-slate-500">Arguments pass as arrays, not shell strings.</p>
          </div>
          <Badge className="bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-200">
            <Shield className="mr-1 h-3 w-3" /> Safe wrapper
          </Badge>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <label className="space-y-1 text-sm font-medium">
            Output directory
            <input className={fieldClass()} value={advanced.outputDir} onChange={(e) => updateAdvanced("outputDir", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium">
            Filename template
            <input className={fieldClass()} value={advanced.filenameTemplate} onChange={(e) => updateAdvanced("filenameTemplate", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium">
            Download archive path
            <input className={fieldClass()} value={advanced.archivePath} onChange={(e) => updateAdvanced("archivePath", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium">
            Config file path
            <input className={fieldClass()} value={advanced.configPath} onChange={(e) => updateAdvanced("configPath", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium">
            Cookies mode
            <select className={fieldClass()} value={advanced.cookiesMode} onChange={(e) => updateAdvanced("cookiesMode", e.target.value as AdvancedOptions["cookiesMode"])}>
              <option value="none">None</option>
              <option value="file">Cookies file</option>
              <option value="browser">Browser cookies (warning)</option>
            </select>
          </label>
          <label className="space-y-1 text-sm font-medium">
            Cookies file or browser name
            <input className={fieldClass()} value={advanced.cookiesValue} onChange={(e) => updateAdvanced("cookiesValue", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium">
            Rate limit
            <input className={fieldClass()} placeholder="1M" value={advanced.rateLimit} onChange={(e) => updateAdvanced("rateLimit", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium">
            Retries
            <input className={fieldClass()} value={advanced.retries} onChange={(e) => updateAdvanced("retries", e.target.value)} />
          </label>
          <label className="space-y-1 text-sm font-medium md:col-span-2">
            Proxy
            <input className={fieldClass()} value={advanced.proxy} onChange={(e) => updateAdvanced("proxy", e.target.value)} />
          </label>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {[
            ["writeMetadata", "Write metadata"],
            ["skipExisting", "Skip existing / no part files"],
            ["verbose", "Verbose logs"],
            ["debug", "Debug-friendly output"],
            ["dryRun", "Dry run / simulate"],
          ].map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
              <input
                checked={Boolean(advanced[key as keyof AdvancedOptions])}
                onChange={(e) => updateAdvanced(key as keyof AdvancedOptions, e.target.checked as never)}
                type="checkbox"
              />
              {label}
            </label>
          ))}
        </div>

        <label className="mt-4 block space-y-1 text-sm font-medium">
          Custom extra CLI arguments
          <input className={fieldClass()} value={advanced.extraArgs} onChange={(e) => updateAdvanced("extraArgs", e.target.value)} />
        </label>

          <div className="mt-4 overflow-auto rounded-xl bg-slate-950 p-3 font-mono text-xs text-slate-100">
            {generatedArgs.length ? readableCommand(settings.galleryDlPath, generatedArgs) : "Generated command preview appears here."}
        </div>
      </Card>
    );
  }

  function renderDashboard() {
    return (
      <div className="space-y-5">
        {notice && (
          <div className="flex items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-100">
            <AlertTriangle className="h-4 w-4" />
            {notice}
          </div>
        )}

        <div className="grid gap-5 xl:grid-cols-[1.2fr_0.8fr]">
          <Card>
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h1 className="text-2xl font-bold">Download Queue</h1>
                <p className="text-sm text-slate-500">Paste gallery URLs to download.</p>
              </div>
              <Badge className="bg-blue-100 text-blue-700 dark:bg-blue-950 dark:text-blue-200">Beginner friendly</Badge>
            </div>
            <textarea
              className={`${fieldClass()} min-h-32`}
              placeholder="https://example.com/gallery/..."
              value={urlInput}
              onChange={(event) => setUrlInput(event.target.value)}
            />
            <div className="mt-4 flex flex-wrap gap-2">
              <Button onClick={() => addToQueue()}>
                <Download className="h-4 w-4" /> Download
              </Button>
              <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl bg-transparent px-3 py-2 text-sm font-semibold text-slate-700 transition hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800">
                <Upload className="h-4 w-4" /> Upload .txt
                <input
                  accept=".txt,text/plain"
                  className="hidden"
                  onChange={(event) => importUrlsFromTxt(event.target.files?.[0])}
                  type="file"
                />
              </label>
              <Button variant="ghost" onClick={() => copyCommand()}>
                <Clipboard className="h-4 w-4" /> Copy command
              </Button>
            </div>
          </Card>

          <Card>
            <h2 className="text-lg font-bold">Quick Download</h2>
            <p className="mb-4 text-sm text-slate-500">Download a single URL.</p>
            <label className="space-y-1 text-sm font-medium">
              URL
              <input className={fieldClass()} value={quickUrl} onChange={(e) => setQuickUrl(e.target.value)} />
            </label>
            <label className="mt-3 block space-y-1 text-sm font-medium">
              Output folder
              <input className={fieldClass()} value={advanced.outputDir} onChange={(e) => updateAdvanced("outputDir", e.target.value)} />
            </label>
            <label className="mt-3 block space-y-1 text-sm font-medium">
              Filename preset
              <select className={fieldClass()} value={advanced.filenameTemplate} onChange={(e) => updateAdvanced("filenameTemplate", e.target.value)}>
                <option value="">gallery-dl default</option>
                <option value="{category}/{title}/{filename}.{extension}">Site / title / filename</option>
                <option value="{author}/{title}/{num}.{extension}">Author / title / number</option>
              </select>
            </label>
            <div className="mt-4 flex gap-2">
              <Button onClick={async () => { await addToQueue(quickUrl); }}>
                <Download className="h-4 w-4" /> Download now
              </Button>
              <Button variant="ghost" onClick={() => setAdvancedOpen(!advancedOpen)}>
                {advancedOpen ? "Hide" : "Show"} advanced
              </Button>
            </div>
          </Card>
        </div>

        {advancedOpen && renderAdvancedOptions()}

        <div className="grid gap-5 xl:grid-cols-3">
          <Card>
            <h2 className="text-lg font-bold">Recent activity</h2>
            <div className="mt-3 space-y-3">
              {historyItems.slice(0, 4).length === 0 && (
                <div className="rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-300">
                  <p className="font-medium text-slate-800 dark:text-slate-100">No downloads finished yet</p>
                  <p className="mt-1">Completed and failed downloads will appear here with status, file counts, and retry options.</p>
                  <Button variant="ghost" onClick={() => setScreen("dashboard")}>Add your first URL</Button>
                </div>
              )}
              {historyItems.slice(0, 4).map((item) => (
                <div key={item.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm">{item.urls[0] || item.url || "Unknown URL"}</p>
                    <Badge className={statusTone[item.status]}>{item.status}</Badge>
                  </div>
                  <p className="mt-1 text-xs text-slate-500">{formatDate(item.date)} · {item.filesDownloaded} file(s)</p>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold">gallery-dl health</h2>
                <p className="text-sm text-slate-500">Executable check and safe wrapper state.</p>
              </div>
              <Badge className={healthState === "success" ? statusTone.Completed : healthState === "failed" ? statusTone.Failed : statusTone.Pending}>
                {healthState === "success" ? "Healthy" : healthState === "failed" ? "Error" : "Not checked"}
              </Badge>
            </div>
            <div className="mt-4 space-y-3 text-sm">
              <div>
                <p className="text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Executable</p>
                <p className="font-semibold">{shortPathName(settings.galleryDlPath)}</p>
                <p className="mt-1 break-all font-mono text-xs text-slate-500 dark:text-slate-400">{settings.galleryDlPath || "Not set"}</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Version</p>
                  <p className="truncate font-medium">{healthState === "failed" ? "Unavailable" : version || "Not checked"}</p>
                </div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
                  <p className="text-xs text-slate-500 dark:text-slate-400">Safe mode</p>
                  <p className="font-medium">{settings.safeMode ? "Enabled" : "Disabled"}</p>
                </div>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">Last check: {formatDate(lastHealthCheck)}</p>
            </div>
            <div className="mt-4"><Button onClick={checkVersion}>Check now</Button></div>
          </Card>
          <Card>
            <h2 className="text-lg font-bold">Queue snapshot</h2>
            <div className="mt-3 grid grid-cols-2 gap-3 text-sm">
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">Pending<br /><span className="text-xl font-semibold">{queueSummary.Pending}</span></div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">Running<br /><span className="text-xl font-semibold">{queueSummary.Running}</span></div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">Completed<br /><span className="text-xl font-semibold">{queueSummary.Completed}</span></div>
              <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-950">Files<br /><span className="text-xl font-semibold">{queueSummary.files}</span></div>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  function renderQueueTable() {
    return (
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold">Queue</h2>
            <p className="text-sm text-slate-500">{tasks.length ? `${tasks.length} task(s)` : "No tasks yet."}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" onClick={toggleSelectAllQueue} disabled={!tasks.length}>
              <ListChecks className="h-4 w-4" /> {selectedIds.length === tasks.length && tasks.length ? "Clear selection" : "Select all"}
            </Button>
            <Button variant="secondary" onClick={startSelected} disabled={!selectedIds.length}>
              <Play className="h-4 w-4" /> Download
            </Button>
            <Button variant="ghost" onClick={cancelSelected} disabled={!selectedIds.length}>
              <Square className="h-4 w-4" /> Cancel
            </Button>
            <Button variant="ghost" onClick={() => setTasks((current) => retryFailed(current))} disabled={queueSummary.Failed === 0}>
              <RotateCcw className="h-4 w-4" /> Retry failed
            </Button>
            <Button variant="ghost" onClick={() => setTasks((current) => removeTasks(current, selectedIds))} disabled={!selectedIds.length}>
              <Trash2 className="h-4 w-4" /> Remove
            </Button>
          </div>
        </div>

        <div className="mb-4 grid gap-3 md:grid-cols-5">
          {[
            ["Pending", queueSummary.Pending],
            ["Running", queueSummary.Running],
            ["Completed", queueSummary.Completed],
            ["Failed", queueSummary.Failed],
            ["Total files", queueSummary.files],
          ].map(([label, value]) => (
            <div key={label} className="rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-950">
              <p className="text-xs text-slate-500">{label}</p>
              <p className="text-2xl font-semibold">{value}</p>
            </div>
          ))}
        </div>

        <div className="overflow-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="min-w-full text-left text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 dark:bg-slate-950">
              <tr>
                <th className="p-3"></th>
                <th className="p-3">URL</th>
                <th className="p-3">Site</th>
                <th className="p-3">Status</th>
                <th className="p-3">Progress</th>
                <th className="p-3">Files</th>
                <th className="p-3">Output</th>
                <th className="p-3">Start / End</th>
                <th className="p-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tasks.length === 0 && (
                <tr>
                  <td className="p-8 text-center text-slate-500" colSpan={9}>
                    <div className="mx-auto max-w-sm">
                      <ListChecks className="mx-auto mb-3 h-8 w-8 text-slate-400" />
                      <p className="font-medium text-slate-700 dark:text-slate-200">No queued downloads yet</p>
                      <p className="mt-1 text-sm">Paste URLs on Dashboard or use Quick Download to create your first task.</p>
                    </div>
                  </td>
                </tr>
              )}
              {tasks.map((task) => (
                <tr
                  key={task.id}
                  className={`cursor-pointer border-t border-slate-200 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-950 ${selectedTaskId === task.id ? "bg-blue-50/70 dark:bg-blue-950/30" : ""}`}
                  onClick={() => setSelectedTaskId(task.id)}
                >
                  <td className="p-3">
                    <input
                      onClick={(event) => event.stopPropagation()}
                      checked={selectedIds.includes(task.id)}
                      onChange={(e) =>
                        setSelectedIds((current) =>
                          e.target.checked ? [...current, task.id] : current.filter((id) => id !== task.id),
                        )
                      }
                      type="checkbox"
                    />
                  </td>
                  <td className="max-w-64 truncate p-3 font-normal" title={task.urls.join("\n")}>
                    {task.urls[0] || "—"}
                    {task.urls.length > 1 && <span className="ml-2 text-xs text-slate-500">+{task.urls.length - 1}</span>}
                  </td>
                  <td className="p-3">{task.site}</td>
                  <td className="p-3"><Badge className={statusTone[task.status]}>{task.status}</Badge></td>
                  <td className="p-3">
                    <div className="space-y-1">
                      <div className="h-2 w-28 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                        <div
                          className={`h-full ${task.status === "Running" && !task.totalFiles ? "animate-pulse bg-blue-500" : "bg-blue-600"}`}
                          style={{ width: `${task.status === "No files" || task.status === "Skipped" ? 0 : task.progress}%` }}
                        />
                      </div>
                      <p className="text-xs text-slate-500">
                        {task.totalFiles ? `${task.progress}%` : task.status === "Running" ? "Unknown progress" : task.progress ? `${task.progress}%` : "—"}
                      </p>
                    </div>
                  </td>
                  <td className="p-3">
                    <div>{task.downloadedFiles}</div>
                    {!!task.skippedFiles && <div className="text-xs text-slate-500">{task.skippedFiles} skipped</div>}
                  </td>
                  <td className="max-w-48 truncate p-3">{task.outputDir || "Default"}</td>
                  <td className="p-3 text-xs text-slate-500">
                    Started: {formatDate(task.startedAt)}
                    <br />
                    Duration: {formatDuration(task.startedAt, task.finishedAt)}
                  </td>
                  <td className="p-3">
                    <div className="flex flex-wrap gap-1" onClick={(event) => event.stopPropagation()}>
                      <Button variant="ghost" onClick={() => startTask(task)} disabled={!taskCanStart(task.status)}>
                        <Play className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" onClick={() => cancelGalleryDl(task.id)} disabled={!taskCanCancel(task.status)}>
                        <Square className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" onClick={() => openFolder(inferDownloadedFolder(task, settings.defaultOutputDir))} disabled={!task.outputDir && !settings.defaultOutputDir}>
                        <FolderOpen className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" onClick={() => copyCommand(task)}>
                        <Copy className="h-4 w-4" />
                      </Button>
                      <Button variant="ghost" onClick={() => { setSelectedTaskId(task.id); setScreen("logs"); }}>
                        <Eye className="h-4 w-4" />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-950">
          {selectedTask ? (
            <>
              <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold">Task details</h3>
                  <p className="text-sm text-slate-500">{selectedTask.urls.length} URL(s) · {selectedTask.site} · {statusReason(selectedTask)}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="ghost" onClick={() => startTask(selectedTask)} disabled={!taskCanStart(selectedTask.status)}>Retry</Button>
                  <Button variant="ghost" onClick={() => openFolder(inferDownloadedFolder(selectedTask, settings.defaultOutputDir))} disabled={!selectedTask.outputDir && !settings.defaultOutputDir}>Open folder</Button>
                  <Button variant="ghost" onClick={() => copyCommand(selectedTask)}>Copy command</Button>
                  <Button variant="ghost" onClick={() => { setLogTaskId(selectedTask.id); setScreen("logs"); }}>View logs</Button>
                  <Button variant="danger" onClick={() => { setTasks((current) => removeTasks(current, [selectedTask.id])); setSelectedTaskId(null); }}>Delete</Button>
                  <Button variant="ghost" onClick={() => setSelectedTaskId(null)}>Close</Button>
                </div>
              </div>
              <div className="grid gap-3 text-sm md:grid-cols-4">
                <div className="rounded-xl bg-white p-3 dark:bg-slate-900"><p className="text-xs text-slate-500">Downloaded</p><p className="text-xl font-semibold">{selectedTask.downloadedFiles}</p></div>
                <div className="rounded-xl bg-white p-3 dark:bg-slate-900"><p className="text-xs text-slate-500">Skipped</p><p className="text-xl font-semibold">{selectedTask.skippedFiles || 0}</p></div>
                <div className="rounded-xl bg-white p-3 dark:bg-slate-900"><p className="text-xs text-slate-500">Errors</p><p className="text-xl font-semibold">{selectedTask.errorCount || 0}</p></div>
                <div className="rounded-xl bg-white p-3 dark:bg-slate-900"><p className="text-xs text-slate-500">Exit code</p><p className="text-xl font-semibold">{selectedTask.exitCode ?? "—"}</p></div>
                <div>
                  <p className="text-xs font-medium uppercase text-slate-500">URLs</p>
                  <div className="mt-1 max-h-24 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-xs text-slate-100">
                    {selectedTask.urls.map((url) => <div key={url} className="break-all">{url}</div>)}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase text-slate-500">Command</p>
                  <div className="mt-1 max-h-24 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-xs text-slate-100">
                    {readableCommand(settings.galleryDlPath, selectedTask.commandArgs)}
                  </div>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase text-slate-500">Output folder</p>
                  <p className="break-all">{selectedTask.outputDir || "Default folder"}</p>
                  <p className="mt-2 text-xs text-slate-500">Started {formatDate(selectedTask.startedAt)} · Duration {formatDuration(selectedTask.startedAt, selectedTask.finishedAt)}</p>
                </div>
                <div>
                  <p className="text-xs font-medium uppercase text-slate-500">Recent logs</p>
                  <div className="mt-1 max-h-24 overflow-auto rounded-lg bg-white p-2 text-xs dark:bg-slate-900">
                    {selectedTask.logs.slice(-4).map((log) => <p key={log.id} className="truncate">{log.level}: {redactSensitiveText(log.message)}</p>)}
                    {!selectedTask.logs.length && <p className="text-slate-500">No logs yet.</p>}
                  </div>
                </div>
              </div>
            </>
          ) : (
            <div className="grid gap-3 text-sm md:grid-cols-3">
              <div>
                <h3 className="font-semibold">Select a task to view details</h3>
                <p className="mt-1 text-slate-500">Details include final reason, output folder, generated command, counts, and recent logs.</p>
              </div>
              <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
                <p className="font-medium">Status guide</p>
                <p className="mt-1 text-slate-500">Completed = new files. Skipped = already present/archive. No files = successful run with no reported downloads.</p>
              </div>
              <div className="rounded-xl bg-white p-3 dark:bg-slate-900">
                <p className="font-medium">Recent errors</p>
                <p className="mt-1 text-slate-500">{errorLogs.length ? `${errorLogs.length} errors found. Open Logs for details.` : "No errors logged."}</p>
              </div>
            </div>
          )}
        </div>
      </Card>
    );
  }

  function renderProfiles() {
    return (
      <div className="grid gap-5 xl:grid-cols-[0.8fr_1.2fr]">
        <Card>
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-2xl font-bold">Config Profiles</h1>
            <div className="flex gap-2">
              <Button onClick={() => setProfiles((current) => [...current, createProfile()])}>New</Button>
              <Button variant="danger" onClick={deleteSelectedProfile} disabled={!selectedProfile || profiles.length <= 1}>
                Delete
              </Button>
            </div>
          </div>
          <div className="space-y-2">
            {profiles.map((profile) => (
              <button
                className={`w-full rounded-xl border p-3 text-left ${selectedProfileId === profile.id ? "border-blue-500 bg-blue-50 dark:bg-blue-950" : "border-slate-200 dark:border-slate-800"}`}
                key={profile.id}
                onClick={() => setSelectedProfileId(profile.id)}
                type="button"
              >
                <div className="font-semibold">{profile.name}</div>
                <div className="text-xs text-slate-500">{profile.outputDir || "No output folder set"}</div>
              </button>
            ))}
          </div>
          <textarea className={`${fieldClass()} mt-4 min-h-28`} placeholder="Paste exported profiles JSON" value={profileImport} onChange={(e) => setProfileImport(e.target.value)} />
          <div className="mt-2 flex gap-2">
            <Button variant="ghost" onClick={exportProfilesToFile}><Upload className="h-4 w-4" /> Export</Button>
            <Button variant="ghost" onClick={() => { try { setProfiles(importProfiles(profileImport)); setNotice("Profiles imported."); } catch (error) { setNotice(String(error)); } }}><Download className="h-4 w-4" /> Import</Button>
          </div>
        </Card>

        {selectedProfile && (
          <Card>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold">Profile Editor</h2>
                {profileDirty && <p className="text-sm text-amber-600">Unsaved profile changes.</p>}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={saveSelectedProfile}><Save className="h-4 w-4" /> Save profile</Button>
                <Button variant="ghost" onClick={duplicateSelectedProfile}>Duplicate</Button>
                <Button variant="ghost" onClick={resetSelectedProfile}>Reset to default</Button>
              </div>
            </div>
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="font-semibold">Basic</h3>
                <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">Profile name, output location, and filename layout.</p>
                <div className="grid gap-4 md:grid-cols-2">
                  {([
                    ["name", "Profile name", "Shown in profile lists."],
                    ["outputDir", "Output folder", "Base download folder for this profile."],
                    ["filenameTemplate", "Filename template", "gallery-dl filename format string."],
                  ] as Array<[keyof Profile, string, string]>).map(([key, label, help]) => (
                    <label className="space-y-1 text-sm font-medium" key={key}>
                      <span>{label}</span>
                      <div className="flex gap-2">
                        <input className={fieldClass()} value={String(selectedProfile[key] || "")} onChange={(e) => updateProfile(key, e.target.value as never)} />
                        {key === "outputDir" && (
                          <Button variant="ghost" onClick={() => browsePath(true, (path) => updateProfile(key, path as never))}>Browse</Button>
                        )}
                      </div>
                      <p className="text-xs font-normal text-slate-500 dark:text-slate-400">{help}</p>
                    </label>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="font-semibold">Network / Runtime</h3>
                <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">Cookies, rate limits, retries, and proxy settings.</p>
                <div className="grid gap-4 md:grid-cols-2">
                  <label className="space-y-1 text-sm font-medium">
                    Cookies mode
                    <select
                      className={fieldClass()}
                      value={selectedProfile.cookiesMode}
                      onChange={(e) => updateProfile("cookiesMode", e.target.value as Profile["cookiesMode"])}
                    >
                      <option value="none">none</option>
                      <option value="file">file</option>
                      <option value="browser">browser</option>
                    </select>
                    <p className="text-xs font-normal text-slate-500 dark:text-slate-400">Browser cookies may expose login data. Use only when allowed.</p>
                  </label>
                  {([
                    ["rateLimit", "Rate limit", "Example: 1M or 500K."],
                    ["retries", "Retries", "Retry count for failed requests."],
                    ["proxy", "Proxy", "Optional proxy URL."],
                  ] as Array<[keyof Profile, string, string]>).map(([key, label, help]) => (
                    <label className="space-y-1 text-sm font-medium" key={key}>
                      <span>{label}</span>
                      <input className={fieldClass()} value={String(selectedProfile[key] || "")} onChange={(e) => updateProfile(key, e.target.value as never)} />
                      <p className="text-xs font-normal text-slate-500 dark:text-slate-400">{help}</p>
                    </label>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 p-4 dark:border-slate-800">
                <h3 className="font-semibold">Advanced</h3>
                <p className="mb-4 text-sm text-slate-500 dark:text-slate-400">Archive/config paths, extra args, and raw config JSON.</p>
                <div className="grid gap-4 md:grid-cols-2">
                  {([
                    ["archivePath", "Archive file", "Used to skip items already downloaded."],
                    ["configPath", "Config path", "Optional gallery-dl config JSON file."],
                    ["extraArgs", "Extra CLI arguments", "Validated before execution; secrets are redacted."],
                  ] as Array<[keyof Profile, string, string]>).map(([key, label, help]) => (
                    <label className="space-y-1 text-sm font-medium" key={key}>
                      <span>{label}</span>
                      <div className="flex gap-2">
                        <input className={fieldClass()} value={String(selectedProfile[key] || "")} onChange={(e) => updateProfile(key, e.target.value as never)} />
                        {["archivePath", "configPath"].includes(key) && (
                          <Button variant="ghost" onClick={() => browsePath(false, (path) => updateProfile(key, path as never))}>Browse</Button>
                        )}
                      </div>
                      <p className="text-xs font-normal text-slate-500 dark:text-slate-400">{help}</p>
                    </label>
                  ))}
                </div>
                <label className="mt-4 block space-y-1 text-sm font-medium">
                  gallery-dl config JSON
                  <textarea
                    className={`${fieldClass()} min-h-40 font-mono`}
                    value={selectedProfile.jsonConfig}
                    onChange={(e) => {
                      const value = e.target.value;
                      setConfigError(validateProfileJson(value));
                      updateProfile("jsonConfig", value);
                    }}
                  />
                </label>
                {configError ? <p className="mt-2 text-sm text-rose-600">{configError}</p> : <p className="mt-2 text-sm text-emerald-600">JSON valid.</p>}
              </div>
            </div>
          </Card>
        )}
      </div>
    );
  }

  async function exportVisibleLogs(text: string) {
    const path = await saveDialog({
      defaultPath: "gdl-gui-logs.txt",
      filters: [{ name: "Text", extensions: ["txt"] }],
    });
    if (!path) return;

    await writeTextFile(path, text);
    setNotice(`Logs exported to ${path}.`);
  }

  async function exportProfilesToFile() {
    const path = await saveDialog({
      defaultPath: "gdl-gui-profiles.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    if (!path) return;

    await writeTextFile(path, exportProfiles(profiles));
    setNotice(`Profiles exported to ${path}.`);
  }

  function renderLogs() {
    const visibleLogText = filteredLogs.map((log) => `${log.timestamp} ${log.level} ${redactSensitiveText(log.message)}`).join("\n");

    return (
      <Card>
        {errorLogs.length > 0 && (
          <div className="mb-4 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-100">
            <div className="font-semibold">{errorLogs.length} errors found</div>
            <p className="break-words">Latest: {redactSensitiveText(errorLogs[errorLogs.length - 1].message)}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="danger" onClick={() => setLogLevel("error")}>View only errors</Button>
              <Button variant="ghost" onClick={() => copyToClipboard(redactSensitiveText(errorLogs[errorLogs.length - 1].message), "Latest error copied.")}>Copy latest error</Button>
              <Button variant="ghost" onClick={() => { setLogTaskId(errorLogs[errorLogs.length - 1].taskId); setSelectedTaskId(errorLogs[errorLogs.length - 1].taskId); setScreen("queue"); }}>Open related task</Button>
            </div>
          </div>
        )}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Logs / Terminal Output</h1>
          <div className="flex flex-wrap gap-2">
            <select className={fieldClass()} value={logTaskId} onChange={(e) => setLogTaskId(e.target.value)}>
              <option value="all">All tasks</option>
              {tasks.map((task) => <option key={task.id} value={task.id}>{task.site} · {task.urls[0] || task.id}</option>)}
            </select>
            <select className={fieldClass()} value={logLevel} onChange={(e) => setLogLevel(e.target.value)}>
              <option value="all">All levels</option>
              <option value="info">Info</option>
              <option value="warning">Warning</option>
              <option value="error">Error</option>
              <option value="debug">Debug</option>
            </select>
            <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-slate-800">
              <input checked={autoScrollLogs} onChange={(e) => setAutoScrollLogs(e.target.checked)} type="checkbox" />
              Auto-scroll
            </label>
            <div className="relative">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input className={`${fieldClass()} pl-9`} value={logQuery} onChange={(e) => setLogQuery(e.target.value)} placeholder="Search logs" />
            </div>
            <Button variant="ghost" onClick={() => copyToClipboard(visibleLogText, "Visible logs copied.")}>Copy visible</Button>
            <Button variant="ghost" onClick={() => exportVisibleLogs(visibleLogText)}>Export</Button>
            <Button variant="ghost" onClick={() => setTasks((current) => current.map((task) => ({ ...task, logs: [] })))}>Clear logs</Button>
          </div>
        </div>
        <div className={`mt-5 max-h-[65vh] space-y-1 overflow-auto rounded-xl bg-slate-950 p-4 font-mono text-xs leading-6 text-slate-100 ${autoScrollLogs ? "scroll-smooth" : ""}`}>
          {filteredLogs.length === 0 && (
            <div className="py-10 text-center font-sans text-sm text-slate-400">
              <Terminal className="mx-auto mb-3 h-8 w-8" />
              <p className="font-medium text-slate-200">No logs match current filters</p>
              <p className="mt-1">Realtime stdout/stderr appears here after downloads start. Use filters, search, copy visible, export, or clear logs from controls above.</p>
            </div>
          )}
          {filteredLogs.map((log) => (
            <div key={log.id} className={`whitespace-pre-wrap break-words ${log.level === "error" ? "text-rose-300" : log.level === "warning" ? "text-amber-300" : "text-slate-200"}`}>
              [{new Date(log.timestamp).toLocaleTimeString()}] [{log.level}] [{log.site}] {redactSensitiveText(log.message)}
            </div>
          ))}
        </div>
      </Card>
    );
  }

  function renderHistory() {
    return (
      <Card>
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold">Download History</h1>
          <Button variant="ghost" onClick={() => clearHistory().then(() => setHistoryItems([]))}><Trash2 className="h-4 w-4" /> Clear history</Button>
        </div>
        <div className="mb-4 flex flex-wrap gap-2">
          {(["All", "Completed", "Failed", "No files"] as const).map((filter) => (
            <Button key={filter} variant={historyFilter === filter ? "primary" : "ghost"} onClick={() => setHistoryFilter(filter)}>{filter}</Button>
          ))}
          <div className="relative min-w-72">
            <Search className="absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <input className={`${fieldClass()} pl-9`} value={historyQuery} onChange={(e) => setHistoryQuery(e.target.value)} placeholder="Search URL or site" />
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          {filteredHistory.length === 0 && (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-slate-500 dark:border-slate-800 dark:text-slate-300 md:col-span-2">
              <History className="mx-auto mb-3 h-8 w-8 text-slate-400" />
              <p className="font-medium text-slate-700 dark:text-slate-100">{historyItems.length ? "No matching history items" : "No download history yet"}</p>
              <p className="mx-auto mt-1 max-w-md text-sm">Completed, failed, skipped, and no-file runs will appear here with output folder, command, file counts, and retry actions.</p>
              <div className="mt-4">
                <Button onClick={() => setScreen("dashboard")}>Back to Dashboard</Button>
              </div>
            </div>
          )}
          {filteredHistory.map((item) => {
            const urls = item.urls.length ? item.urls : item.url ? [item.url] : [];
            const command = item.commandArgs.length ? readableCommand(settings.galleryDlPath, item.commandArgs) : redactSensitiveText(item.commandUsed || "");
            return (
              <div key={item.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{urls.length > 1 ? `${urls.length} URLs` : urls[0] || "Unknown URL"}</p>
                    <p className="text-xs text-slate-500">{item.site} · {formatDate(item.date)} · {formatDuration(item.startedAt, item.finishedAt, item.durationMs)}</p>
                    <p className="truncate text-xs text-slate-500">{item.outputFolder || "Default folder"} · {item.filesDownloaded} file(s) · {item.skippedFiles || 0} skipped · {item.errorCount || 0} errors</p>
                    <p className="mt-1 line-clamp-2 text-xs text-slate-500">{statusReason(item)}</p>
                  </div>
                  <Badge className={statusTone[item.status]}>{item.status}</Badge>
                </div>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button variant="ghost" onClick={() => retryHistoryItem(item)}>Retry</Button>
                  <Button variant="ghost" onClick={() => openFolder(inferDownloadedFolder(item, settings.defaultOutputDir))}>Open folder</Button>
                  <Button variant="ghost" onClick={() => copyToClipboard(command, "Command copied with sensitive values redacted.")}>Copy command</Button>
                  <Button variant="ghost" onClick={() => deleteHistoryItem(item.id).then(() => setHistoryItems((current) => current.filter((row) => row.id !== item.id)))}>Delete</Button>
                </div>
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm text-slate-500">Show URLs</summary>
                  <div className="mt-2 max-h-28 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-xs text-slate-100">{urls.map((url) => <div key={url}>{url}</div>)}</div>
                </details>
                <details className="mt-2">
                  <summary className="cursor-pointer text-sm text-slate-500">Show command</summary>
                  <div className="mt-2 max-h-28 overflow-auto rounded-lg bg-slate-950 p-2 font-mono text-xs text-slate-100">{command || "No command stored."}</div>
                </details>
              </div>
            );
          })}
        </div>
      </Card>
    );
  }

  function renderSettings() {
    return (
      <div className="grid gap-5 xl:grid-cols-[1fr_0.8fr]">
        <Card>
          <h1 className="text-2xl font-bold">Settings</h1>
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <label className="space-y-1 text-sm font-medium md:col-span-2">
              <span>Path to gallery-dl executable</span>
              <div className="flex gap-2">
                <input className={fieldClass()} value={settings.galleryDlPath} onChange={(e) => setSettings({ ...settings, galleryDlPath: e.target.value })} />
                <Button variant="ghost" onClick={() => browsePath(false, (path) => setSettings({ ...settings, galleryDlPath: path }))}>Browse</Button>
                <Button variant="ghost" onClick={autoDetectGalleryDl}>Auto-detect</Button>
              </div>
              <p className="text-xs font-normal text-slate-500">Use full path or `gallery-dl` if it is available on PATH.</p>
            </label>
            <label className="space-y-1 text-sm font-medium">
              <span>Default download folder</span>
              <div className="flex gap-2">
                <input className={fieldClass()} value={settings.defaultOutputDir} onChange={(e) => setSettings({ ...settings, defaultOutputDir: e.target.value })} />
                <Button variant="ghost" onClick={() => browsePath(true, (path) => setSettings({ ...settings, defaultOutputDir: path }))}>Browse</Button>
              </div>
              <p className="text-xs font-normal text-slate-500">Fallback output location for new downloads.</p>
            </label>
            <label className="space-y-1 text-sm font-medium">
              Theme
              <select className={fieldClass()} value={settings.theme} onChange={(e) => setSettings({ ...settings, theme: e.target.value as AppSettings["theme"] })}>
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium">
              Concurrency
              <input className={fieldClass()} min={1} max={8} type="number" value={settings.maxConcurrentDownloads} onChange={(e) => setSettings({ ...settings, maxConcurrentDownloads: Math.max(1, Number(e.target.value) || 1) })} />
              <p className="text-xs font-normal text-slate-500">Minimum 1. Higher values may trigger rate limits.</p>
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
              <input checked={settings.notificationsEnabled} onChange={(e) => setSettings({ ...settings, notificationsEnabled: e.target.checked })} type="checkbox" />
              Notifications
            </label>
            <label className="flex items-center gap-2 rounded-xl border border-slate-200 p-3 text-sm dark:border-slate-800">
              <input checked={settings.safeMode} onChange={(e) => setSettings({ ...settings, safeMode: e.target.checked })} type="checkbox" />
              Safe mode
            </label>
          </div>
          <div className="mt-5 border-t border-slate-200 pt-4 dark:border-slate-800">
            <Button onClick={checkVersion}><CheckCircle2 className="h-4 w-4" /> Test gallery-dl</Button>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="ghost" onClick={() => openFolder(settings.defaultOutputDir)}><FolderOpen className="h-4 w-4" /> Open default download folder</Button>
              <Button variant="ghost" onClick={() => appPaths && openFolder(appPaths.data_dir)} disabled={!appPaths}><FolderOpen className="h-4 w-4" /> Open app data folder</Button>
              <Button variant="ghost" onClick={() => loadSettingsFromDisk().then(setSettings)}><RotateCcw className="h-4 w-4" /> Reload saved</Button>
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">Test result</h2>
              <p className="text-sm text-slate-500 dark:text-slate-400">Latest executable check result.</p>
            </div>
            <Badge className={healthState === "success" ? statusTone.Completed : healthState === "failed" ? statusTone.Failed : statusTone.Pending}>
              {healthState === "success" ? "Healthy" : healthState === "failed" ? "Error" : "Not checked"}
            </Badge>
          </div>
          <div className="mt-3 space-y-3 rounded-xl bg-slate-950 p-4 text-sm text-slate-100">
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Version</p>
              <p className="break-all font-mono">{healthState === "success" ? version : "—"}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Executable</p>
              <p className="break-all font-mono">{settings.galleryDlPath || "Not set"}</p>
            </div>
            <div>
              <p className="text-xs uppercase tracking-wide text-slate-400">Last checked</p>
              <p>{formatDate(lastHealthCheck)}</p>
            </div>
            {healthState === "failed" && (
              <div>
                <p className="text-xs uppercase tracking-wide text-rose-300">Error</p>
                <p className="break-words text-rose-200">{version}</p>
              </div>
            )}
          </div>
          <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-800 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-100">
            Safe mode blocks shell execution flags, redacts secrets from logs, and warns before browser cookies.
          </div>
          <div className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">
            <div className="font-semibold">Portable storage</div>
            <p className="mt-1">Mode: {appPaths?.portable ? "Portable" : "System app data"}</p>
            <p className="mt-1 break-all font-mono text-xs">{appPaths?.data_dir || "Resolving data directory..."}</p>
            <p className="mt-2 text-xs text-slate-500">
              Portable mode activates when a file named <code>gdl-gui.portable</code> is placed next to the executable, or when <code>GDL_GUI_PORTABLE=1</code> is set.
            </p>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-100 text-slate-950 dark:bg-slate-950 dark:text-slate-50">
      <aside className="fixed inset-y-0 left-0 hidden w-64 border-r border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 lg:block">
        <div className="mb-8 flex items-center gap-3">
          <div className="rounded-2xl bg-blue-600 p-2 text-white"><Download className="h-6 w-6" /></div>
          <div>
            <div className="font-bold">GDL GUI</div>
            <div className="text-xs text-slate-500">gallery-dl desktop</div>
          </div>
        </div>
        <nav className="space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2 text-sm font-semibold transition ${screen === item.id ? "bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-200" : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"}`}
                key={item.id}
                onClick={() => setScreen(item.id)}
                type="button"
              >
                <Icon className="h-4 w-4" />
                {item.label}
              </button>
            );
          })}
        </nav>
        <div className="absolute bottom-4 left-4 right-4 rounded-2xl border border-slate-200 p-3 text-xs text-slate-500 dark:border-slate-800">
          <Shield className="mb-2 h-4 w-4" />
          Respect site rules, rate limits, and privacy. Cookies and tokens are redacted from logs.
        </div>
      </aside>

      {toast && (
        <div className="fixed right-4 top-4 z-50 flex items-center gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800 shadow-lg dark:border-emerald-900 dark:bg-emerald-950 dark:text-emerald-100">
          <CheckCircle2 className="h-4 w-4" />
          {toast}
        </div>
      )}

      <main className="p-4 lg:ml-64 lg:p-8">
        <div className="mx-auto max-w-7xl">
          <div className="mb-6 flex items-center justify-between">
            <div>
              <p className="text-sm text-slate-500">Modern wrapper for installed gallery-dl</p>
              <h1 className="text-3xl font-bold tracking-tight">{navItems.find((item) => item.id === screen)?.label}</h1>
            </div>
            <div className="flex gap-2">
              <Button variant="ghost" onClick={() => setSettings({ ...settings, theme: settings.theme === "dark" ? "light" : "dark" })}>
                <Moon className="h-4 w-4" />
              </Button>
              {tasks.some((task) => task.status === "Running") && <Loader2 className="h-5 w-5 animate-spin text-blue-600" />}
            </div>
          </div>

          <div className="mb-4 flex gap-2 overflow-auto lg:hidden">
            {navItems.map((item) => (
              <Button key={item.id} variant={screen === item.id ? "primary" : "ghost"} onClick={() => setScreen(item.id)}>
                {item.label}
              </Button>
            ))}
          </div>

          {screen === "dashboard" && renderDashboard()}
          {screen === "queue" && renderQueueTable()}
          {screen === "profiles" && renderProfiles()}
          {screen === "history" && renderHistory()}
          {screen === "logs" && renderLogs()}
          {screen === "settings" && renderSettings()}
        </div>
      </main>
    </div>
  );
}