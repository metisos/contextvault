import { EventEmitter } from "node:events";
import type { ChangeEvent } from "./types.js";

export class EventBus {
  private emitter = new EventEmitter();

  emit(evt: ChangeEvent): void {
    this.emitter.emit("change", evt);
  }

  onChange(fn: (evt: ChangeEvent) => void): () => void {
    this.emitter.on("change", fn);
    return () => this.emitter.off("change", fn);
  }

  setMaxListeners(n: number): void {
    this.emitter.setMaxListeners(n);
  }
}
