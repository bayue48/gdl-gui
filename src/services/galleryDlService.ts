import { invoke } from "@tauri-apps/api/core";
import { listen, UnlistenFn } from "@tauri-apps/api/event";
import {
  AdvancedOptions,
  DownloadTask,
  GalleryDlLogEvent,
  GalleryDlStatusEvent,
  Profile,
} from "../types";

const blockedExtraArgs = new Set([
  "--exec",
  "--exec-after",
  "--exec-before",
  "--write-pages",
  "--write-unsupported",
]);

export function parseExtraArgs(input: string): string[] {
  const args: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if ((char === '"' || char === "'") && quote === null) {
      quote = char;
      continue;
    }

    if (char === quote) {
      quote = null;
      continue;
    }

    if (/\s/.test(char) && quote === null) {
      if (current.trim()) {
        args.push(current.trim());
        current = "";
      }
      continue;
    }

    current += char;
  }

  if (quote) {
    throw new Error("Unclosed quote in extra arguments.");
  }

  if (current.trim()) {
    args.push(current.trim());
  }

  validateExtraArgs(args);
  return args;
}

export function validateExtraArgs(args: string[]): void {
  for (const arg of args) {
    if (/[\0\r\n]/.test(arg)) {
      throw new Error("Extra arguments cannot contain control characters.");
    }

    const [flag] = arg.split("=", 1);
    if (blockedExtraArgs.has(flag)) {
      throw new Error(`Unsafe gallery-dl argument blocked: ${flag}`);
    }

    if (/(password|token|authorization|cookie)=/i.test(arg)) {
      throw new Error("Do not put secrets, cookies, tokens, or passwords in extra arguments.");
    }
  }
}

export function isTwitterUrl(urls: string[]): boolean {
  return urls.some((url) => {
    try {
      const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
      return host === "x.com" || host === "twitter.com" || host.endsWith(".twitter.com");
    } catch {
      return false;
    }
  });
}

export function detectSite(urls: string[]): string {
  if (!urls.length) return "Unknown";
  if (isTwitterUrl(urls)) return "Twitter/X";

  try {
    const host = new URL(urls[0]).hostname.replace(/^www\./, "");
    const first = host.split(".")[0];

    return first.charAt(0).toUpperCase() + first.slice(1);
  } catch {
    return "Unknown";
  }
}

export function buildCommandArgs(
  urls: string[],
  options: AdvancedOptions,
  profile?: Profile,
): string[] {
  const args: string[] = [];

  const filenameTemplate = options.filenameTemplate || profile?.filenameTemplate;
  const archivePath = options.archivePath || profile?.archivePath;
  const configPath = options.configPath || profile?.configPath;
  const rateLimit = options.rateLimit || profile?.rateLimit;
  const retries = options.retries || profile?.retries;
  const proxy = options.proxy || profile?.proxy;
  const cookiesMode = options.cookiesMode !== "none" ? options.cookiesMode : profile?.cookiesMode;
  const cookiesValue = options.cookiesValue || profile?.cookiesValue;

  if (filenameTemplate && !isTwitterUrl(urls)) args.push("--filename", filenameTemplate);
  if (archivePath) args.push("--download-archive", archivePath);
  if (configPath) args.push("--config", configPath);
  if (rateLimit) args.push("--limit-rate", rateLimit);
  if (retries) args.push("--retries", retries);
  if (proxy) args.push("--proxy", proxy);

  if (cookiesMode === "file" && cookiesValue) {
    args.push("--cookies", cookiesValue);
  }

  if (cookiesMode === "browser" && cookiesValue) {
    args.push("--cookies-from-browser", cookiesValue);
  }

  if (options.writeMetadata) args.push("--write-metadata");
  if (options.skipExisting) args.push("--no-part");
  if (options.verbose) args.push("--verbose");
  if (options.debug) args.push("--verbose", "--write-info-json");
  if (options.dryRun) args.push("--simulate");

  const extra = parseExtraArgs(options.extraArgs || profile?.extraArgs || "");
  args.push(...extra);

  args.push(...urls);
  return args;
}

export function getDisplayCommand(executablePath: string, args: string[]): string {
  const quote = (value: string) => {
    const safe = /(cookie|token|authorization|password|secret)/i.test(value)
      ? "[redacted]"
      : value;

    return /\s/.test(safe) ? `"${safe.replace(/"/g, '\\"')}"` : safe;
  };

  return [quote(executablePath), ...args.map(quote)].join(" ");
}

export async function checkGalleryDl(executablePath: string): Promise<string> {
  return invoke<string>("check_gallery_dl", { executablePath });
}

export async function validateArgsWithBackend(args: string[]): Promise<void> {
  await invoke("validate_gallery_dl_args", { args });
}

export async function startGalleryDl(
  executablePath: string,
  args: string[],
  taskId: string,
  workingDir: string,
): Promise<string> {
  await validateArgsWithBackend(args);
  return invoke<string>("start_gallery_dl", {
    request: {
      executable_path: executablePath,
      args,
      task_id: taskId,
      working_dir: workingDir,
    },
  });
}

export async function cancelGalleryDl(taskId: string): Promise<void> {
  await invoke("cancel_gallery_dl", { taskId });
}

export async function listenToGalleryDlEvents(handlers: {
  onLog: (event: GalleryDlLogEvent) => void;
  onStatus: (event: GalleryDlStatusEvent) => void;
}): Promise<UnlistenFn> {
  const unlistenLog = await listen<GalleryDlLogEvent>("gallery-dl://log", (event) =>
    handlers.onLog(event.payload),
  );
  const unlistenStatus = await listen<GalleryDlStatusEvent>("gallery-dl://status", (event) =>
    handlers.onStatus(event.payload),
  );

  return () => {
    unlistenLog();
    unlistenStatus();
  };
}

export function createTask(
  urls: string[],
  args: string[],
  outputDir: string,
  profileId?: string,
): DownloadTask {
  return {
    id: crypto.randomUUID(),
    urls,
    site: detectSite(urls),
    status: "Pending",
    profileId,
    outputDir,
    commandArgs: args,
    createdAt: new Date().toISOString(),
    progress: 0,
    downloadedFiles: 0,
    skippedFiles: 0,
    errorCount: 0,
    logs: [],
  };
}
