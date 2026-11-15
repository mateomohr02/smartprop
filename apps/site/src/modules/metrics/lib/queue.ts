/**
 * Cola de eventos del beacon: junta eventos y los manda en lotes de hasta 20 (`MAX_EVENTS_PER_BATCH` del contrato).
 * Se vacia sola a los `delayMs` del primer evento, al llenarse un lote y cuando el visitante se va (`flush()`).
 * En memoria: ni cookies ni storage (D3).
 */
export const BATCH_SIZE = 20;
export const FLUSH_DELAY_MS = 3_000;

export interface QueueTimers {
  set: (callback: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export class BeaconQueue<T> {
  private events: T[] = [];
  private timer: unknown = null;

  constructor(
    private readonly send: (batch: T[]) => void,
    private readonly timers: QueueTimers = {
      set: (callback, ms) => setTimeout(callback, ms),
      clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    },
    private readonly delayMs: number = FLUSH_DELAY_MS,
  ) {}

  get size(): number {
    return this.events.length;
  }

  push(event: T): void {
    this.events.push(event);
    if (this.events.length >= BATCH_SIZE) {
      this.flush();
      return;
    }
    this.timer ??= this.timers.set(() => this.flush(), this.delayMs);
  }

  /** Manda todo lo pendiente, en lotes de hasta 20. */
  flush(): void {
    if (this.timer !== null) {
      this.timers.clear(this.timer);
      this.timer = null;
    }
    while (this.events.length > 0) {
      const batch = this.events.splice(0, BATCH_SIZE);
      try {
        this.send(batch);
      } catch {
        // mejor esfuerzo: un envio fallido no se reintenta ni rompe la pagina
      }
    }
  }
}
