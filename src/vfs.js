import { VFSError } from "./errors.js";
import { MemoryProvider } from "./providers/memory.js";
import { normalizePath, joinPath } from "./path.js";

const encoder = new TextEncoder();

const REQUIRED_PROVIDER_METHODS = [
  "stat", "readFile", "writeFile", "appendFile", "truncate",
  "mkdir", "readdir", "delete", "rename"
];

function assertOptions(options, name) {
  if (options === null || typeof options !== "object" || Array.isArray(options)) throw new TypeError(name + " must be an object");
  return options;
}
function assertFlag(options, allowed, name) {
  if (options.flag !== undefined && !allowed.includes(options.flag)) throw new TypeError(name + ".flag must be one of: " + allowed.join(", "));
}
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

    if (options.onListenerError !== undefined && typeof options.onListenerError !== "function") throw new TypeError("onListenerError must be a function");
    this.provider = provider;
    this.listeners = new Map();
    this.onListenerError = options.onListenerError;
    this.closed = false;
    this.closePromise = null;
    this.pendingProviderCalls = new Set();
    this.ready = Promise.resolve(this.provider.ready);
  }

  on(type, callback) {
    this.assertOpen();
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
    const callbacks = [...(this.listeners.get(type) ?? []), ...(this.listeners.get("*") ?? [])];
    for (const callback of callbacks) {
      try { callback(event); }
      catch (cause) {
        if (this.onListenerError) {
          try { this.onListenerError(cause, event); }
          catch (handlerError) { console.error("VFS onListenerError failed:", handlerError); }
        } else console.error("VFS event listener failed:", cause);
      }
    }
  }

  assertOpen() {
    if (this.closed) throw new VFSError("EBADF", "VFS instance is closed");
  }

  callProvider(method, ...args) {
    const pending = Promise.resolve().then(() => this.provider[method](...args));
    this.pendingProviderCalls.add(pending);
    pending.then(() => this.pendingProviderCalls.delete(pending), () => this.pendingProviderCalls.delete(pending));
    return pending;
  }

  async stat(path) {
    this.assertOpen();
    await this.ready;
    const result = await this.callProvider("stat", normalizePath(path));
    if (!result || typeof result !== "object" ||
      !["file", "directory"].includes(result.type) ||
      !Number.isSafeInteger(result.size) || result.size < 0 ||
      (result.type === "directory" && result.size !== 0) ||
      !Number.isFinite(result.createdAt) ||
      !Number.isFinite(result.modifiedAt)) {
      throw new TypeError("Provider stat() must return { type, size, createdAt, modifiedAt } with valid values");
    }
    return {
      type: result.type,
      size: result.size,
      createdAt: result.createdAt,
      modifiedAt: result.modifiedAt
    };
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
    this.assertOpen();
    await this.ready;
    const result = await this.callProvider("readFile", normalizePath(path));
    if (!(result instanceof Uint8Array)) {
      throw new TypeError("Provider readFile() must return a Uint8Array");
    }
    return new Uint8Array(result);
  }

  async readTextFile(path, options = {}) {
    const bytes = await this.readFile(path);
    return new TextDecoder(options.encoding ?? "utf-8", { fatal: options.fatal ?? false }).decode(bytes);
  }

  async writeFile(path, data, options = {}) {
    this.assertOpen();
    assertOptions(options, "options");
    assertFlag(options, ["w", "wx"], "options");
    await this.ready;
    path = normalizePath(path);
    await this.callProvider("writeFile", path, toBytes(data), options);
    this.emit("change", { operation: "write", path });
  }

  async writeTextFile(path, text, options = {}) {
    if (typeof text !== "string") throw new TypeError("text must be a string");
    return this.writeFile(path, text, options);
  }

  async appendFile(path, data, options = {}) {
    this.assertOpen();
    assertOptions(options, "options");
    assertFlag(options, ["a", "ax"], "options");
    await this.ready;
    path = normalizePath(path);
    const bytes = toBytes(data);
    await this.callProvider("appendFile", path, bytes, options);
    this.emit("change", { operation: "append", path });
  }

  async truncate(path, size = 0) {
    this.assertOpen();
    await this.ready;
    path = normalizePath(path);
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new TypeError("size must be a non-negative safe integer");
    }
    await this.callProvider("truncate", path, size);
    this.emit("change", { operation: "truncate", path });
  }

  async mkdir(path, options = {}) {
    this.assertOpen();
    assertOptions(options, "options");
    if (options.recursive !== undefined && typeof options.recursive !== "boolean") throw new TypeError("options.recursive must be a boolean");
    await this.ready;
    path = normalizePath(path);
    await this.callProvider("mkdir", path, { recursive: options.recursive ?? true });
    this.emit("change", { operation: "mkdir", path });
  }

  async readdir(path = "/", options = {}) {
    this.assertOpen();
    assertOptions(options, "options");
    if (options.withFileTypes !== undefined && typeof options.withFileTypes !== "boolean") throw new TypeError("options.withFileTypes must be a boolean");
    await this.ready;
    path = normalizePath(path);
    const result = await this.callProvider("readdir", path);
    if (!Array.isArray(result) || Array.from(result).some((name) =>
      typeof name !== "string" || !name || name === "." || name === ".." || name.includes("/") || name.includes("\\") || name.includes("\0")
    )) {
      throw new TypeError("Provider readdir() must return an array of direct child names");
    }
    if (new Set(result).size !== result.length) {
      throw new TypeError("Provider readdir() must not return duplicate entry names");
    }

    const names = [...result].sort((a, b) => a.localeCompare(b));
    if (!options.withFileTypes) return names;

    return Promise.all(names.map(async (name) => ({
      name,
      ...await this.stat(joinPath(path, name))
    })));
  }

  async delete(path, options = {}) {
    this.assertOpen();
    assertOptions(options, "options");
    if (options.recursive !== undefined && typeof options.recursive !== "boolean") throw new TypeError("options.recursive must be a boolean");
    await this.ready;
    path = normalizePath(path);
    await this.callProvider("delete", path, { recursive: options.recursive ?? false });
    this.emit("change", { operation: "delete", path });
  }

  async rename(from, to) {
    this.assertOpen();
    await this.ready;
    from = normalizePath(from);
    to = normalizePath(to);
    if (from === to) {
      await this.stat(from);
      return;
    }
    await this.callProvider("rename", from, to);
    this.emit("change", { operation: "rename", path: from, dest: to });
  }

  async copyFile(from, to, options = {}) {
    this.assertOpen();
    assertOptions(options, "options");
    assertFlag(options, ["w", "wx"], "options");
    await this.ready;
    from = normalizePath(from);
    to = normalizePath(to);
    if (from === to) throw new VFSError("EINVAL", "Source and destination must be different paths", { path: from, dest: to });
    const data = await this.readFile(from);
    await this.callProvider("writeFile", to, data, options);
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

  close() {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    this.closePromise = (async () => {
      try {
        await this.ready;
        while (this.pendingProviderCalls.size) await Promise.allSettled([...this.pendingProviderCalls]);
      } finally {
        try { await this.provider.close?.(); }
        finally { this.listeners.clear(); }
      }
    })();
    return this.closePromise;
  }
}

export { VFSError };
