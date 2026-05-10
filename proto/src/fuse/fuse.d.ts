declare module "@cocalc/fuse-native" {
  interface FuseOps {
    getattr?: (path: string, cb: (code: number, stat?: any) => void) => void;
    readdir?: (path: string, cb: (code: number, names?: string[]) => void) => void;
    open?: (path: string, flags: number, cb: (code: number, fd?: number) => void) => void;
    release?: (path: string, fd: number, cb: (code: number) => void) => void;
    read?: (
      path: string,
      fd: number,
      buffer: Buffer,
      length: number,
      position: number,
      cb: (bytesOrErr: number) => void,
    ) => void;
    write?: (
      path: string,
      fd: number,
      buffer: Buffer,
      length: number,
      position: number,
      cb: (bytesOrErr: number) => void,
    ) => void;
    create?: (path: string, mode: number, cb: (code: number, fd?: number) => void) => void;
    unlink?: (path: string, cb: (code: number) => void) => void;
    truncate?: (path: string, size: number, cb: (code: number) => void) => void;
    ftruncate?: (path: string, fd: number, size: number, cb: (code: number) => void) => void;
    chmod?: (path: string, mode: number, cb: (code: number) => void) => void;
    chown?: (path: string, uid: number, gid: number, cb: (code: number) => void) => void;
    utimens?: (path: string, atime: number, mtime: number, cb: (code: number) => void) => void;
    mkdir?: (path: string, mode: number, cb: (code: number) => void) => void;
    rmdir?: (path: string, cb: (code: number) => void) => void;
    rename?: (src: string, dest: string, cb: (code: number) => void) => void;
    flush?: (path: string, fd: number, cb: (code: number) => void) => void;
    init?: (cb: (code: number) => void) => void;
  }

  interface FuseOptions {
    force?: boolean;
    mkdir?: boolean;
    displayFolder?: string | boolean;
    debug?: boolean;
    allowOther?: boolean;
    autoUnmount?: boolean;
    fsname?: string;
    name?: string;
  }

  class Fuse {
    static EPERM: number;
    static ENOENT: number;
    static EIO: number;
    static EBADF: number;
    static EACCES: number;
    static EEXIST: number;
    static ENOTDIR: number;
    static EISDIR: number;
    static EINVAL: number;
    static ENOSYS: number;
    static unmount(mountpoint: string, cb: (err: Error | null) => void): void;

    constructor(mountpoint: string, ops: FuseOps, opts?: FuseOptions);
    mount(cb: (err: Error | null) => void): void;
    unmount(cb: (err: Error | null) => void): void;
  }

  export = Fuse;
}
