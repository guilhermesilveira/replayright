import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export async function ensureDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true });
}

export async function writeTextFile(
  filePath: string,
  contents: string
): Promise<void> {
  await ensureDir(path.dirname(filePath));
  await writeFile(filePath, contents, "utf8");
}

export async function readTextFile(filePath: string): Promise<string> {
  return readFile(filePath, "utf8");
}

export async function fileExists(filePath: string): Promise<boolean> {
  try {
    await readFile(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function emptyDirectory(dirPath: string): Promise<void> {
  await ensureDir(dirPath);
  const entries = await readdir(dirPath, { withFileTypes: true });

  await Promise.all(
    entries
      .filter((entry) => entry.name !== ".git")
      .map((entry) =>
        rm(path.join(dirPath, entry.name), { force: true, recursive: true })
      )
  );
}

export async function removePath(targetPath: string): Promise<void> {
  await rm(targetPath, { force: true, recursive: true });
}

export async function findFirstFileByName(
  rootPath: string,
  fileName: string,
  ignoredDirectories = new Set([".git", "node_modules", "dist", ".tmp"])
): Promise<string | null> {
  const entries = await readdir(rootPath, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(rootPath, entry.name);

    if (entry.isFile() && entry.name === fileName) {
      return fullPath;
    }

    if (entry.isDirectory() && !ignoredDirectories.has(entry.name)) {
      const nested = await findFirstFileByName(fullPath, fileName, ignoredDirectories);
      if (nested) {
        return nested;
      }
    }
  }

  return null;
}
