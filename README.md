# VFS

A lightweight, provider-based Virtual File System library for JavaScript.

## Features

- Promise-based file and directory APIs
- Provider-based storage architecture
- In-memory storage with `MemoryProvider`
- Persistent browser storage with `IndexedDBProvider`
- Path normalization
- File and directory metadata
- Change events
- Binary and UTF-8 text file operations
- No runtime dependencies

## Installation

Load the ESM bundle from jsDelivr:

```js
import { VFS, MemoryProvider, IndexedDBProvider } from "https://cdn.jsdelivr.net/gh/YSAS4331/VFS@main/vfs.min.js";
```

## Quick start

```js
import { VFS } from "https://cdn.jsdelivr.net/gh/YSAS4331/VFS@main/vfs.min.js";

const fs = new VFS();

await fs.mkdir("/src");
await fs.writeTextFile("/src/main.js", 'console.log("Hello, VFS");');

const source = await fs.readTextFile("/src/main.js");
console.log(source);

console.log(await fs.readdir("/src"));
console.log(await fs.stat("/src/main.js"));
```

## Providers

The VFS core delegates storage operations to a provider. If no provider is supplied, an in-memory provider is used.

### MemoryProvider

```js
import { VFS, MemoryProvider } from "https://cdn.jsdelivr.net/gh/YSAS4331/VFS@main/vfs.min.js";

const fs = new VFS({
  provider: new MemoryProvider()
});
```

### IndexedDBProvider

IndexedDB storage persists across page reloads and browser sessions, subject to the browser's storage policies.

```js
import { VFS, IndexedDBProvider } from "https://cdn.jsdelivr.net/gh/YSAS4331/VFS@main/vfs.min.js";

const fs = new VFS({
  provider: new IndexedDBProvider({
    name: "my-app-files"
  })
});

await fs.ready;
await fs.mkdir("/project");
await fs.writeTextFile("/project/main.js", 'console.log("Persistent");');
```

The database contains an `entries` object store keyed by virtual path. Files are stored as binary data; directories are explicit entries. The default database name is `VFS`. Use a different name when an application needs an independent filesystem. IndexedDB must be available in the current browser context.

### Custom providers

Custom providers can be supplied through the `provider` option. The provider contract consists of asynchronous methods:

- `stat(path)` — returns `type`, `size`, `createdAt`, and `modifiedAt`
- `readFile(path)` — returns a `Uint8Array`
- `writeFile(path, data, options)`
- `mkdir(path, options)`
- `readdir(path)` — returns direct child names
- `delete(path, options)`
- `rename(from, to)`

All paths passed to providers are normalized absolute virtual paths. Providers may expose a `ready` promise for initialization and a `close()` method for cleanup. VFS awaits `ready` before filesystem operations and calls `close()` when the VFS instance is closed.

## API

### File operations

- `readFile(path)` — returns file contents as a `Uint8Array`
- `readTextFile(path, options?)` — reads UTF-8 text
- `writeFile(path, data, options?)` — writes a string, ArrayBuffer, or typed array
- `writeTextFile(path, text, options?)` — writes text
- `copyFile(from, to, options?)` — copies a file

### Directory and metadata operations

- `mkdir(path, { recursive? }?)` — creates a directory; recursive defaults to true
- `readdir(path?)` — returns sorted child names; path defaults to `/`
- `stat(path)` — returns `type`, `size`, `createdAt`, and `modifiedAt`
- `exists(path)` — checks whether a path exists
- `isFile(path)` / `isDirectory(path)` — checks the entry type
- `delete(path, { recursive? }?)` — deletes a file or directory; recursive defaults to false
- `rename(from, to)` — moves or renames a file or directory

Paths are normalized to absolute virtual paths. Both slash styles are accepted as separators. Attempts to traverse above the virtual root remain at the root.

### Events

`fs.on(type, callback)` subscribes to an event and returns an unsubscribe function. Use `fs.off(type, callback)` to unsubscribe manually.

The `change` event is emitted after successful writes, directory creation, deletion, and rename operations.

```js
const unsubscribe = fs.on("change", (event) => {
  console.log(event.operation, event.path, event.dest);
});

await fs.writeTextFile("/note.txt", "Hello");
unsubscribe();
```

Events include `type`, `operation`, `path`, and a Unix-millisecond `timestamp`. Rename events also include `dest`. A wildcard subscription (`fs.on("*", callback)`) receives all emitted events. `copyFile()` also emits a `copy` event after the destination write succeeds.

### Lifecycle

- `fs.ready` — promise for provider initialization
- `fs.close()` — closes the provider, if supported, and clears listeners

## Errors

Operations reject with `VFSError` for filesystem errors. Its `code` property uses familiar codes such as `ENOENT`, `EEXIST`, `ENOTDIR`, `EISDIR`, `ENOTEMPTY`, and `EINVAL`.

## Development

The `codes/` directory is the publish root. Its contents are copied to the root of the `main` branch.

- `codes/index.js` — public ESM entry point
- `codes/src/` — implementation modules
- `codes/vfs.min.js` — generated ESM bundle
- `codes/test.html` — browser test page

Pushes to `dev` bundle `codes/index.js` into `codes/vfs.min.js`, then publish the complete contents of `codes/` to the root of `main`. The repository-level README and LICENSE are copied alongside the published files.

## Status

The core API, in-memory provider, and IndexedDB provider are implemented. Provider behavior still needs broader browser-based runtime testing.

## License

MIT
