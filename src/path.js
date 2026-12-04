import { error } from "./errors.js";

export function normalizePath(input) {
  if (typeof input !== "string" || input.includes("\0")) {
    throw error("EINVAL", String(input));
  }

  const parts = [];
  for (const part of input.replace(/\\/g, "/").split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (parts.length) parts.pop();
      continue;
    }
    parts.push(part);
  }
  return "/" + parts.join("/");
}

export function dirname(path) {
  const normalized = normalizePath(path);
  if (normalized === "/") return "/";
  const index = normalized.lastIndexOf("/");
  return index === 0 ? "/" : normalized.slice(0, index);
}

export function basename(path) {
  const normalized = normalizePath(path);
  return normalized === "/" ? "" : normalized.slice(normalized.lastIndexOf("/") + 1);
}

export function joinPath(...parts) {
  if (parts.some((part) => typeof part !== "string")) {
    throw error("EINVAL", String(parts.find((part) => typeof part !== "string")));
  }
  return normalizePath(parts.filter(Boolean).join("/"));
}
