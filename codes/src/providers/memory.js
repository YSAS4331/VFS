import { error } from "../errors.js";
import { dirname, normalizePath } from "../path.js";

const cloneBytes = (value) => new Uint8Array(value);
function touchDirectory(nodes, path) {
  const node = nodes.get(path);
  if (node?.type === "directory") node.modifiedAt = Date.now();
}

function getNode(nodes, path) {
  const parent = dirname(path);
  const parentNode = nodes.get(parent);
  if (!parentNode) throw error("ENOENT", parent);
  if (parentNode.type !== "directory") throw error("ENOTDIR", parent);

  const node = nodes.get(path);
  if (!node) throw error("ENOENT", path);
  return node;
}

export class MemoryProvider {
  constructor() {
    const now = Date.now();
    this.nodes = new Map([
      ["/", { type: "directory", createdAt: now, modifiedAt: now }]
    ]);
  }

  async stat(path) {
    path = normalizePath(path);
    const node = getNode(this.nodes, path);
    return {
      type: node.type,
      size: node.type === "file" ? node.data.byteLength : 0,
      createdAt: node.createdAt,
      modifiedAt: node.modifiedAt
    };
  }

  async readFile(path) {
    path = normalizePath(path);
    const node = getNode(this.nodes, path);
    if (node.type === "directory") throw error("EISDIR", path);
    return cloneBytes(node.data);
  }

  async writeFile(path, data, options = {}) {
    path = normalizePath(path);
    if (path === "/") throw error("EISDIR", path);
    const parent = dirname(path);
    const parentNode = getNode(this.nodes, parent);
    if (parentNode.type !== "directory") throw error("ENOTDIR", parent);

    const existing = this.nodes.get(path);
    if (existing?.type === "directory") throw error("EISDIR", path);
    if (existing && options.flag === "wx") throw error("EEXIST", path);

    const now = Date.now();
    this.nodes.set(path, {
      type: "file",
      data: cloneBytes(data),
      createdAt: existing?.createdAt ?? now,
      modifiedAt: now
    });
    if (!existing) touchDirectory(this.nodes, parent);
  }

  async appendFile(path, data, options = {}) {
    path = normalizePath(path);
    if (path === "/") throw error("EISDIR", path);
    const parent = dirname(path);
    const parentNode = getNode(this.nodes, parent);
    if (parentNode.type !== "directory") throw error("ENOTDIR", parent);

    const existing = this.nodes.get(path);
    if (existing?.type === "directory") throw error("EISDIR", path);
    if (existing && options.flag === "ax") throw error("EEXIST", path);

    const previous = existing?.data ?? new Uint8Array();
    const appended = new Uint8Array(previous.byteLength + data.byteLength);
    appended.set(previous);
    appended.set(data, previous.byteLength);

    const now = Date.now();
    this.nodes.set(path, {
      type: "file",
      data: appended,
      createdAt: existing?.createdAt ?? now,
      modifiedAt: now
    });
    if (!existing) touchDirectory(this.nodes, parent);
  }

  async truncate(path, size = 0) {
    path = normalizePath(path);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new TypeError("size must be a non-negative safe integer");
    }

    const node = getNode(this.nodes, path);
    if (node.type === "directory") throw error("EISDIR", path);

    const data = new Uint8Array(size);
    data.set(node.data.subarray(0, size));
    node.data = data;
    node.modifiedAt = Date.now();
  }

  async mkdir(path, options = {}) {
    path = normalizePath(path);
    if (path === "/") {
      if (!options.recursive) throw error("EEXIST", path);
      return;
    }
    const parts = path.slice(1).split("/");
    let current = "";
    for (let i = 0; i < parts.length; i++) {
      current += "/" + parts[i];
      const existing = this.nodes.get(current);
      if (existing) {
        if (existing.type !== "directory") throw error("ENOTDIR", current);
        if (!options.recursive && i === parts.length - 1) throw error("EEXIST", current);
        continue;
      }
      if (!options.recursive && i !== parts.length - 1) throw error("ENOENT", current);
      const parent = this.nodes.get(dirname(current));
      if (!parent) throw error("ENOENT", dirname(current));
      if (parent.type !== "directory") throw error("ENOTDIR", dirname(current));
      const now = Date.now();
      this.nodes.set(current, { type: "directory", createdAt: now, modifiedAt: now });
      touchDirectory(this.nodes, dirname(current));
    }
  }

  async readdir(path) {
    path = normalizePath(path);
    const node = getNode(this.nodes, path);
    if (node.type !== "directory") throw error("ENOTDIR", path);
    const prefix = path === "/" ? "/" : path + "/";
    const entries = [];
    for (const candidate of this.nodes.keys()) {
      if (!candidate.startsWith(prefix) || candidate === path) continue;
      const rest = candidate.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      entries.push(rest);
    }
    return entries.sort((a, b) => a.localeCompare(b));
  }

  async delete(path, options = {}) {
    path = normalizePath(path);
    if (path === "/") throw error("EINVAL", path);
    const node = getNode(this.nodes, path);
    if (node.type === "directory") {
      const prefix = path + "/";
      const descendants = [...this.nodes.keys()].filter((key) => key.startsWith(prefix));
      if (descendants.length && !options.recursive) throw error("ENOTEMPTY", path);
      for (const key of descendants) this.nodes.delete(key);
    }
    this.nodes.delete(path);
    touchDirectory(this.nodes, dirname(path));
  }

  async rename(from, to) {
    from = normalizePath(from);
    to = normalizePath(to);
    if (from === "/" || to === "/") throw error("EINVAL", from, to);
    const source = getNode(this.nodes, from);
    if (from === to) return;
    if (this.nodes.has(to)) throw error("EEXIST", to);
    const parentPath = dirname(to);
    const parent = getNode(this.nodes, parentPath);
    if (parent.type !== "directory") throw error("ENOTDIR", parentPath);
    if (source.type === "directory" && to.startsWith(from + "/")) throw error("EINVAL", from, to);

    const sourceParent = dirname(from);
    const destinationParent = dirname(to);
    const moved = [...this.nodes.entries()].filter(([path]) => path === from || path.startsWith(from + "/"));
    for (const [path] of moved) this.nodes.delete(path);
    for (const [path, node] of moved) {
      const nextPath = to + path.slice(from.length);
      this.nodes.set(nextPath, { ...node, data: node.data ? cloneBytes(node.data) : undefined });
    }
    touchDirectory(this.nodes, sourceParent);
    if (destinationParent !== sourceParent) touchDirectory(this.nodes, destinationParent);
  }
}
