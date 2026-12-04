# VFS

A lightweight, provider-based Virtual File System library for JavaScript.

## Features

- Promise-based file and directory APIs
- Provider-based storage architecture
- In-memory storage with `MemoryProvider`
- Path normalization with root traversal protection
- File and directory metadata
- Change events
- Binary and UTF-8 text file operations
- No runtime dependencies

## Installation

Load the ESM bundle from jsDelivr:

```js
import { VFS, MemoryProvider } from "https://cdn.jsdelivr.net/gh/YSAS4331/VFS@main/vfs.min.js";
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

### Custom providers

A custom provider is passed to `new VFS({ provider })`. The provider must be an object and implement every required method listed below. The constructor validates these methods immediately and throws a `TypeError` listing any missing methods. The VFS awaits each method's result; implementations may use async methods or return values directly where appropriate. The VFS core expects the following **required asynchronous methods**:

| Method | Contract |
|---|---|
| `stat(path)` | Returns an object with `type` (`"file"` or `"directory"`), non-negative safe-integer `size` (bytes; directories use 0), and finite numeric `createdAt` and `modifiedAt` timestamps. VFS validates and returns a plain metadata object. |
| `readFile(path)` | Returns file contents as a `Uint8Array`. VFS validates the type and returns a defensive copy. Rejects if the path is missing or is a directory. |
| `writeFile(path, data, options)` | Writes bytes to a file. `data` is always a `Uint8Array`. Supports `{ flag: "wx" }` to reject an existing destination. |
| `appendFile(path, data, options)` | Appends bytes, creating the file if needed. `data` is always a `Uint8Array`. Supports `{ flag: "ax" }` to reject an existing file. |
| `truncate(path, size)` | Resizes an existing file to `size` bytes. Expanding must fill new bytes with `0x00`. |
| `mkdir(path, options)` | Creates a directory. `options.recursive` is a boolean; VFS supplies `true` by default. |
| `readdir(path)` | Returns an array of unique direct child names (non-empty strings without path separators, `.` or `..`), not recursive paths. VFS validates and sorts the result. |
| `delete(path, options)` | Deletes a file or directory. `options.recursive` controls deletion of non-empty directories; VFS supplies `false` by default. |
| `rename(from, to)` | Moves a file or directory. The destination must not already exist. |

Filesystem failures should reject with an error whose `code` matches the documented VFS error codes (for example, `ENOENT`, `EEXIST`, `ENOTDIR`, or `EISDIR`). Provider implementations should use `VFSError` (or a compatible error carrying a stable `code`) for filesystem failures; unexpected programming errors should remain ordinary errors rather than being silently reclassified.

The provider may additionally expose:

- `ready` — a promise that settles when provider initialization is complete. VFS awaits it before filesystem operations.
- `close()` — an optional cleanup method called by `fs.close()`.

The provider does **not** need to implement `copyFile`, `exists`, `isFile`, `isDirectory`, text decoding, or event dispatch. Those are handled by the VFS layer. `copyFile()` is composed from the provider's `readFile()` and `writeFile()` methods.

## API

### File operations

- `readFile(path)` — returns file contents as a `Uint8Array`
- `readTextFile(path, options?)` — reads UTF-8 text
- `writeFile(path, data, options?)` — writes a string, ArrayBuffer, or typed array
- `writeTextFile(path, text, options?)` — writes text
- `appendFile(path, data, options?)` — appends bytes or text; creates the file if it does not exist
- `truncate(path, size?)` — resizes a file in bytes; defaults to 0, and fills expanded bytes with `0x00`; size must be a non-negative safe integer
- `copyFile(from, to, options?)` — copies a file; copying a path onto itself rejects with `EINVAL`

### Directory and metadata operations

- `mkdir(path, { recursive? }?)` — creates a directory; recursive defaults to true
- `readdir(path?, { withFileTypes? }?)` — returns sorted child names; with `withFileTypes: true`, returns entry objects containing `name`, `type`, `size`, `createdAt`, and `modifiedAt`; path defaults to `/`
- `stat(path)` — returns `type`, `size`, `createdAt`, and `modifiedAt`
- `exists(path)` — checks whether a path exists
- `isFile(path)` / `isDirectory(path)` — checks the entry type
- `delete(path, { recursive? }?)` — deletes a file or directory; recursive defaults to false
- `rename(from, to)` — moves or renames a file or directory; renaming an existing path to itself is a no-op

Paths are normalized to absolute virtual paths. Both slash styles are accepted as separators. Attempts to traverse above the virtual root remain at the root. The exported `normalizePath`, `dirname`, `basename`, and `joinPath` helpers accept string paths; `joinPath` rejects non-string segments with `EINVAL`.

### Events

`fs.on(type, callback)` subscribes to an event and returns an unsubscribe function. Use `fs.off(type, callback)` to unsubscribe manually.

Every successful mutation emits one `change` event. Listener exceptions do not turn a successful filesystem operation into a rejection. Supply `new VFS({ onListenerError(error, event) })` to receive listener failures; without it, failures are logged to the console. Its `operation` is one of `mkdir`, `write`, `append`, `truncate`, `delete`, `rename`, or `copy`. Events include `type`, `operation`, `path`, and a Unix-millisecond `timestamp`. For `rename` and `copy`, `path` is the source path and `dest` is the destination path; for other operations, `path` is the affected path. Failed operations emit no `change` event.

```js
const unsubscribe = fs.on("change", (event) => {
  console.log(event.operation, event.path, event.dest);
});

await fs.writeTextFile("/note.txt", "Hello");
unsubscribe();
```

A wildcard subscription (`fs.on("*", callback)`) receives all emitted events. `copyFile()` also emits a separate `copy` event after the destination write succeeds.

### Lifecycle

- `fs.ready` — promise for provider initialization
- `fs.close()` — waits for provider initialization to settle and for already-started provider operations to finish, then closes the provider if supported and clears listeners (including when initialization rejects). It is idempotent; operations after closing begins reject with `EBADF`.

## Errors

Operations reject with `VFSError` for filesystem errors. Its `code` property uses familiar codes such as `ENOENT`, `EEXIST`, `ENOTDIR`, `EISDIR`, `ENOTEMPTY`, and `EINVAL`, plus `EBADF` for a closed instance.

## Development

The `codes/` directory is the publish root. Its contents are copied to the root of the `main` branch.

- `codes/index.js` — public ESM entry point
- `codes/src/` — implementation modules
- `codes/vfs.min.js` — generated ESM bundle
- `codes/test.html` — browser test page

Pushes to `dev` bundle `codes/index.js` into `codes/vfs.min.js`, then publish the complete contents of `codes/` to the root of `main`. The repository-level README and LICENSE are copied alongside the published files.

## Status

The core API and in-memory provider are implemented. The browser test page covers filesystem operations, path helpers, binary data isolation, metadata, append and truncate behavior, provider lifecycle, events, and error cases. Run the browser tests to verify the current source.

## License

MIT
