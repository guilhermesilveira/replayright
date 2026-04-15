export function sanitizeRecordingName(name: string): string {
  const trimmed = name.trim().toLowerCase();

  if (!trimmed) {
    throw new Error("Recording name cannot be empty");
  }

  const sanitized = trimmed
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .replace(/[_\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  if (!sanitized) {
    throw new Error("Recording name must contain at least one alphanumeric character");
  }

  return sanitized;
}

export function getRecordingBranchName(name: string): string {
  return `recordings/${sanitizeRecordingName(name)}`;
}
