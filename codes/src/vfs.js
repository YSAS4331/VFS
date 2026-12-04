import { VFSError } from "./errors.js";
import { MemoryProvider } from "./providers/memory.js";
import { normalizePath, joinPath } from "./path.js";

const encoder = new TextEncoder();

const REQUIRED_PROVIDER_METHODS = [
  "stat", "readFile", "writeFile", "appendFile", "truncate",
  "mkdir", "readdir", "delete", "rename"
];

function toBytes(value) {
  if (typeof value === "string") return encoder.encode(value);
  if (value instanceof Uint8Array) return new Uint8Array(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  throw new TypeError("File data must be a string, ArrayBuffer, or typed array.");
}

export class VFS {
  constructor(options = {}) {
    const provider = options.provider ?? new MemoryProvider();
    if ((typeof provider !== "object" && typeof provider !== "function") || provider === null) {
      throw new TypeError("provider must be an object");
    }

    const missing = REQUIRED_PROVIDER_METHODS.filter((method) => typeof provider[method] !== "function");
    if (missing.length) {
      throw new TypeError("provider is missing required methods: " + missing.join(", "));
    }

    this.provider = provider;
    this.listeners = new Map();
    this.ready = Promise.resolve(this.provider.ready);
  }

  on(type, callback) {
    if (typeof callback !== "function") throw new TypeError("callback must be a function");
    const listeners = this.listeners.get(type) ?? new Set();
    listeners.add(callback);
    this.listeners.set(type, listeners);
    return () => this.off(type, callback);
  }

  off(type, callback) {
    const listeners = this.listeners.get(type);
    if (!listeners) return;
    listeners.delete(callback);
    if (!listeners.size) this.listeners.delete(type);
  }

  emit(type, detail) {
    const event = Object.freeze({ type, ...detail, timestamp: Date.now() });
    for (const callback of this.listeners.get(type) ?? []) callback(event);
    for (const callback of this.listeners.get("*") ?? []) callback(event);
  }

  async stat(path) {
    await this.ready;
    return this.provider.stat(normalizePath(path));
  }

  async exists(path) {
    try {
      await this.stat(path);
      return true;
    } catch (cause) {
      if (cause?.code === "ENOENT") return false;
      throw cause;
    }
  }

  async readFile(path) {
    await this.ready;
    return this.provider.readFile(normalizePath(path));
  }

  async readTextFile(path, options = {}) {
    const bytes = await this.readFile(path);
    return new TextDecoder(options.encoding ?? "utf-8", { fatal: options.fatal ?? false }).decode(bytes);
  }

  async writeFile(path, data, options = {}) {
    await this.ready;
    path = normalizePath(path);
    await this.provider.writeFile(path, toBytes(data), options);
    this.emit("change", { operation: "write", path });
  }

  async writeTextFile(path, text, options = {}) {
    if (typeof text !== "string") throw new TypeError("text must be a string");
    return this.writeFile(path, text, options);
  }

  async appendFile(path, data, options = {}) {
    await this.ready;
    path = normalizePath(path);
    const bytes = toBytes(data);
    await this.provider.appendFile(path, bytes, options);
    this.emit("change", { operation: "append", path });
  }

  async truncate(path, size = 0) {
    await this.ready;
    path = normalizePath(path);
    await this.provider.truncate(path, size);
    this.emit("change", { operation: "truncate", path });
  }

  async mkdir(path, options = {}) {
    await this.ready;
    path = normalizePath(path);
    await this.provider.mkdir(path, { recursive: options.recursive ?? true });
    this.emit("change", { operation: "mkdir", path });
  }

  async readdir(path = "/", options = {}) {
    await this.ready;
    path = normalizePath(path);
    const names = [...await this.provider.readdir(path)].sort((a, b) => a.localeCompare(b));
    if (!options.withFileTypes) return names;

    return Promise.all(names.map(async (name) => ({
      name,
      ...await this.provider.stat(joinPath(path, name))
    })));
  }

  async delete(path, options = {}) {
    await this.ready;
    path = normalizePath(path);
    await this.provider.delete(path, { recursive: options.recursive ?? false });
    this.emit("change", { operation: "delete", path });
  }

  async rename(from, to) {
    await this.ready;
    from = normalizePath(from);
    to = normalizePath(to);
    if (from === to) {
      await this.provider.stat(from);
      return;
    }
    await this.provider.rename(from, to);
    this.emit("change", { operation: "rename", path: from, dest: to });
  }

  async copyFile(from, to, options = {}) {
    await this.ready;
    from = normalizePath(from);
    to = normalizePath(to);
    const data = await this.provider.readFile(from);
    await this.provider.writeFile(to, data, options);
    this.emit("change", { operation: "copy", path: from, dest: to });
    this.emit("copy", { path: from, dest: to });
  }

  async isFile(path) {
    try { return (await this.stat(path)).type === "file"; }
    catch (cause) { if (cause?.code === "ENOENT") return false; throw cause; }
  }

  async isDirectory(path) {
    try { return (await this.stat(path)).type === "directory"; }
    catch (cause) { if (cause?.code === "ENOENT") return false; throw cause; }
  }

  async close() {
    try {
      await this.ready;
    } finally {
      try {
        await this.provider.close?.();
      } finally {
        this.listeners.clear();
      }
    }
  }
}

export { VFSError };
