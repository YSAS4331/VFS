export class VFSError extends Error {
  constructor(code, message, options = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = "VFSError";
    this.code = code;
    if (options.path !== undefined) this.path = options.path;
    if (options.dest !== undefined) this.dest = options.dest;
  }
}

export function error(code, path, dest) {
  const messages = {
    ENOENT: `No such file or directory: ${path}`,
    EEXIST: `File already exists: ${path}`,
    ENOTDIR: `Not a directory: ${path}`,
    EISDIR: `Is a directory: ${path}`,
    ENOTEMPTY: `Directory is not empty: ${path}`,
    EINVAL: `Invalid path: ${path}`,
    ENOTSUP: "The provider does not support this operation.",
    EBADF: "The VFS instance is closed."
  };
  return new VFSError(code, messages[code] ?? `VFS error: ${code}`, { path, dest });
}
