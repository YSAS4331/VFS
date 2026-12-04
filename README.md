# VFS

A lightweight, provider-based Virtual File System library for JavaScript.

VFS is designed to provide a consistent file and directory API across different storage backends. It is intended to work in browsers and other JavaScript environments without requiring a package manager.

## Goals

- A storage-agnostic core with pluggable providers
- A consistent, promise-based API
- File and directory operations
- Path normalization and validation
- Change events
- Browser-friendly ESM distribution
- No runtime dependencies

## Planned providers

- `MemoryProvider`
- `IndexedDBProvider`
- `FileSystemProvider` (File System Access API)

Provider availability and support will be documented as implementations are added.

## Development

The development source lives in `codes/` on the `dev` branch.

Pushes to `dev` run the build workflow. The workflow bundles and minifies the ESM entry point, then publishes the distributable and documentation to `main`. The generated browser bundle is named `vfs.min.js`.

## Status

VFS is under active development. The public API and provider contract are not finalized yet.

## License

MIT
