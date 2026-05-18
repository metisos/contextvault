// Storage middleware — attaches the StorageProvider to every request as
// `req.storage`. Routes call this instead of touching raw SQLite/Mongo.
//
// The provider itself is constructed once at daemon boot via
// makeStorageProvider() (env-driven: STORAGE_PROVIDER=sqlite|mongo) and held
// as a closure here.

import type { NextFunction, Request, Response } from "express";
import type { StorageProvider } from "../storage/types.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      storage: StorageProvider;
      storageKind: "sqlite" | "mongo";
    }
  }
}

export function storageMiddleware(opts: {
  provider: StorageProvider;
  kind: "sqlite" | "mongo";
}) {
  return (req: Request, _res: Response, next: NextFunction) => {
    req.storage = opts.provider;
    req.storageKind = opts.kind;
    next();
  };
}
