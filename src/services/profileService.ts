import { DEFAULT_DOWNLOAD_ROOT, DEFAULT_GALLERY_DL_CONFIG_PATH, Profile } from "../types";
import { readAppJsonArray, writeAppJson } from "./appStorageService";

const PROFILE_FILE = "profiles.json";
const PROFILE_KEY = "gdl-gui:profiles";
const OLD_DOWNLOAD_ROOTS = new Set(["downloads", "E:\\Downloads", "E:\\Downloads\\gallery-dl"]);

function migrateOutputDir(path?: string): string {
  return path && !OLD_DOWNLOAD_ROOTS.has(path) ? path : DEFAULT_DOWNLOAD_ROOT;
}

export const starterProfiles: Profile[] = [
  {
    id: "default",
    name: "Default",
    outputDir: DEFAULT_DOWNLOAD_ROOT,
    filenameTemplate: "",
    archivePath: "",
    cookiesMode: "none",
    cookiesValue: "",
    configPath: DEFAULT_GALLERY_DL_CONFIG_PATH,
    rateLimit: "1M",
    retries: "3",
    proxy: "",
    extraArgs: "",
    safeMode: true,
    jsonConfig: "{}",
  },
  {
    id: "testing",
    name: "Testing / dry-run",
    outputDir: DEFAULT_DOWNLOAD_ROOT,
    filenameTemplate: "",
    archivePath: "",
    cookiesMode: "none",
    cookiesValue: "",
    configPath: DEFAULT_GALLERY_DL_CONFIG_PATH,
    rateLimit: "",
    retries: "1",
    proxy: "",
    extraArgs: "--simulate",
    safeMode: true,
    jsonConfig: "{}",
  },
];

function normalizeProfile(profile: Profile): Profile {
  return {
    ...starterProfiles[0],
    ...profile,
    outputDir: migrateOutputDir(profile.outputDir),
    configPath: profile.configPath || DEFAULT_GALLERY_DL_CONFIG_PATH,
  };
}

export function loadProfiles(): Profile[] {
  const raw = localStorage.getItem(PROFILE_KEY);
  if (!raw) return starterProfiles;

  try {
    const parsed = JSON.parse(raw) as Profile[];
    return parsed.length ? parsed.map(normalizeProfile) : starterProfiles;
  } catch {
    return starterProfiles;
  }
}

export async function loadProfilesFromDisk(): Promise<Profile[]> {
  const profiles = await readAppJsonArray<Profile>(PROFILE_FILE, loadProfiles());
  return profiles.length ? profiles.map(normalizeProfile) : starterProfiles;
}

export function saveProfiles(profiles: Profile[]): void {
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profiles));
  writeAppJson(PROFILE_FILE, profiles).catch(() => undefined);
}

export function validateProfileJson(input: string): string | null {
  try {
    JSON.parse(input || "{}");
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : "Invalid JSON";
  }
}

export function createProfile(name = "New Profile"): Profile {
  return {
    ...starterProfiles[0],
    id: crypto.randomUUID(),
    name,
  };
}

export function exportProfiles(profiles: Profile[]): string {
  return JSON.stringify(profiles, null, 2);
}

export function importProfiles(input: string): Profile[] {
  const parsed = JSON.parse(input) as Profile[];

  if (!Array.isArray(parsed)) {
    throw new Error("Profile import must be a JSON array.");
  }

  return parsed;
}