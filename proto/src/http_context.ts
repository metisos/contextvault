// Express Request augmentations, shared by the daemon's middleware AND the cloud
// plugin (whose chat route reads req.org / req.storage). Importing this module —
// even just for its side effect — makes those properties visible to TypeScript.
// The individual middleware files also declare the ones they set; interface
// augmentations merge, so the declarations are additive.

import type { AuthIdentity } from "./auth/types.js";
import type { Org } from "./org/types.js";
import type { StorageProvider } from "./storage/types.js";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      auth?: AuthIdentity;
      org?: Org;
      storage: StorageProvider;
      storageKind: "sqlite" | "mongo";
    }
  }
}

export {};
