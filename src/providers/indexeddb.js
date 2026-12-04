import { error } from "../errors.js";
import { dirname, normalizePath } from "../path.js";

function runTransaction(db, mode, start) {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction("entries", mode);
    let value;
    let failed = false;

    const fail = (cause) => {
      if (failed) return;
      failed = true;
      reject(cause);
      try { transaction.abort(); } catch {}
    };

    transaction.oncomplete = () => {
      if (!failed) resolve(value);
    };
    transaction.onerror = () => fail(transaction.error);
    transaction.onabort = () => fail(transaction.error ?? new Error("IndexedDB transaction aborted."));

    try {
      start(transaction.objectStore("entries"), (result) => { value = result; }, fail);
    } catch (cause) {
      fail(cause);
      transaction.abort();
    }
  });
}

function getAll(store, callback, fail) {
  const request = store.getAll();
  request.onsuccess = () => {
    try {
      callback(request.result);
    } catch (cause) {
      fail(cause);
    }
  };
  request.onerror = () => fail(request.error);
}

export class IndexedDBProvider {
  constructor(options = {}) {
    if (typeof indexedDB === "undefined") {
      throw error("ENOTSUP", "IndexedDB");
    }

    this.name = options.name ?? "VFS";
    this.version = options.version ?? 2;
    this.db = null;
    this.ready = this.open();
  }

  open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(this.name, this.version);

      request.onupgradeneeded = () => {
        const db = request.result;
        const transaction = request.transaction;
        const store = db.objectStoreNames.contains("entries")
          ? transaction.objectStore("entries")
          : db.createObjectStore("entries", { keyPath: "path" });

        // Every filesystem has a root directory. Also seed it when upgrading
        // databases created by earlier VFS versions.
        const rootRequest = store.get("/");
        rootRequest.onsuccess = () => {
          if (rootRequest.result) return;
          const now = Date.now();
          store.put({
            path: "/",
            type: "directory",
            createdAt: now,
            modifiedAt: now
          });
        };
      };

      request.onsuccess = () => {
        this.db = request.result;
        this.db.onversionchange = () => this.close();
        resolve(this);
      };
      request.onerror = () => reject(request.error);
    });
  }

  async stat(path) {
    await this.ready;
    path = normalizePath(path);
    return runTransaction(this.db, "readonly", (store, done, fail) => {
      const request = store.get(path);
      request.onsuccess = () => {
        const entry = request.result;
        if (!entry) return fail(error("ENOENT", path));
        done({
          type: entry.type,
          size: entry.type === "file" ? entry.data.byteLength : 0,
          createdAt: entry.createdAt,
          modifiedAt: entry.modifiedAt
        });
      };
      request.onerror = () => fail(request.error);
    });
  }

  async readFile(path) {
    await this.ready;
    path = normalizePath(path);
    return runTransaction(this.db, "readonly", (store, done, fail) => {
      const request = store.get(path);
      request.onsuccess = () => {
        const entry = request.result;
        if (!entry) return fail(error("ENOENT", path));
        if (entry.type === "directory") return fail(error("EISDIR", path));
        done(new Uint8Array(entry.data));
      };
      request.onerror = () => fail(request.error);
    });
  }

  async writeFile(path, data, options = {}) {
    await this.ready;
    path = normalizePath(path);
    if (path === "/") throw error("EISDIR", path);

    return runTransaction(this.db, "readwrite", (store, done, fail) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const entries = new Map(request.result.map((entry) => [entry.path, entry]));
        const parentPath = dirname(path);
        const parent = entries.get(parentPath);
        if (!parent) return fail(error("ENOENT", parentPath));
        if (parent.type !== "directory") return fail(error("ENOTDIR", parentPath));

        const existing = entries.get(path);
        if (existing?.type === "directory") return fail(error("EISDIR", path));
        if (existing && options.flag === "wx") return fail(error("EEXIST", path));

        const now = Date.now();
        store.put({
          path,
          type: "file",
          data: new Uint8Array(data),
          createdAt: existing?.createdAt ?? now,
          modifiedAt: now
        });
        done();
      };
      request.onerror = () => fail(request.error);
    });
  }

  async mkdir(path, options = {}) {
    await this.ready;
    path = normalizePath(path);
    if (path === "/") return;

    return runTransaction(this.db, "readwrite", (store, done, fail) => {
      getAll(store, (all) => {
        const entries = new Map(all.map((entry) => [entry.path, entry]));
        const parts = path.slice(1).split("/");
        let current = "";

        for (let i = 0; i < parts.length; i++) {
          current += "/" + parts[i];
          const existing = entries.get(current);
          if (existing) {
            if (existing.type !== "directory") return fail(error("ENOTDIR", current));
            if (!options.recursive && i === parts.length - 1) return fail(error("EEXIST", current));
            continue;
          }

          if (!options.recursive && i !== parts.length - 1) return fail(error("ENOENT", dirname(current)));
          const parentPath = dirname(current);
          const parent = entries.get(parentPath);
          if (!parent) return fail(error("ENOENT", parentPath));
          if (parent.type !== "directory") return fail(error("ENOTDIR", parentPath));

          const now = Date.now();
          const entry = { path: current, type: "directory", createdAt: now, modifiedAt: now };
          entries.set(current, entry);
          store.put(entry);
        }
        done();
      }, fail);
    });
  }

  async readdir(path = "/") {
    await this.ready;
    path = normalizePath(path);
    return runTransaction(this.db, "readonly", (store, done, fail) => {
      getAll(store, (entries) => {
        const directory = entries.find((entry) => entry.path === path);
        if (!directory) return fail(error("ENOENT", path));
        if (directory.type !== "directory") return fail(error("ENOTDIR", path));

        const prefix = path === "/" ? "/" : path + "/";
        const names = entries
          .map((entry) => entry.path)
          .filter((candidate) => candidate.startsWith(prefix) && candidate !== path)
          .map((candidate) => candidate.slice(prefix.length))
          .filter((rest) => rest && !rest.includes("/"));
        done([...new Set(names)].sort((a, b) => a.localeCompare(b)));
      }, fail);
    });
  }

  async delete(path, options = {}) {
    await this.ready;
    path = normalizePath(path);
    if (path === "/") throw error("EINVAL", path);

    return runTransaction(this.db, "readwrite", (store, done, fail) => {
      getAll(store, (entries) => {
        const target = entries.find((entry) => entry.path === path);
        if (!target) return fail(error("ENOENT", path));

        const descendants = entries.filter((entry) => entry.path.startsWith(path + "/"));
        if (target.type === "directory" && descendants.length && !options.recursive) {
          return fail(error("ENOTEMPTY", path));
        }

        for (const entry of descendants) store.delete(entry.path);
        store.delete(path);
        done();
      }, fail);
    });
  }

  async rename(from, to) {
    await this.ready;
    from = normalizePath(from);
    to = normalizePath(to);
    if (from === "/" || to === "/") throw error("EINVAL", from, to);
    if (from === to) return;

    return runTransaction(this.db, "readwrite", (store, done, fail) => {
      getAll(store, (entries) => {
        const source = entries.find((entry) => entry.path === from);
        if (!source) return fail(error("ENOENT", from));
        if (entries.some((entry) => entry.path === to)) return fail(error("EEXIST", to));
        if (source.type === "directory" && to.startsWith(from + "/")) {
          return fail(error("EINVAL", from, to));
        }

        const parentPath = dirname(to);
        const parent = entries.find((entry) => entry.path === parentPath);
        if (!parent) return fail(error("ENOENT", parentPath));
        if (parent.type !== "directory") return fail(error("ENOTDIR", parentPath));

        const moved = entries.filter((entry) => entry.path === from || entry.path.startsWith(from + "/"));
        for (const entry of moved) store.delete(entry.path);
        for (const entry of moved) {
          const nextPath = to + entry.path.slice(from.length);
          store.put({
            ...entry,
            path: nextPath,
            data: entry.data ? new Uint8Array(entry.data) : undefined,
            modifiedAt: Date.now()
          });
        }
        done();
      }, fail);
    });
  }

  async close() {
    this.db?.close();
    this.db = null;
  }
}
