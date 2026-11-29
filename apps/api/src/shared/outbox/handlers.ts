import type { OutboxJobType } from "@smartprop/shared";
import type { Clock } from "../clock/index.js";

/** Lo que recibe un handler: el job ya reclamado. Solo IDs; el handler lee los datos que necesite. */
export interface JobContext {
  readonly id: string;
  readonly type: OutboxJobType;
  readonly tenantId: string | null;
  readonly payload: Readonly<Record<string, unknown>>;
  /**
   * Clave de idempotencia del job. El handler DEBE pasarla al proveedor externo (p. ej. `Idempotency-Key`
   * de Resend) o dedupear con ella: si el proceso cae despues del efecto y antes de marcar `done`, el job
   * se reintenta y la clave evita el duplicado.
   */
  readonly idempotencyKey: string;
  /** Numero de intento (1 = primera ejecucion). */
  readonly attempt: number;
  readonly clock: Clock;
  /** Se cancela cuando vence la reserva del job: el handler deberia dejar de trabajar. */
  readonly signal: AbortSignal;
}

/**
 * Ejecuta el efecto externo. Corre FUERA de toda transaccion (no retiene la fila ni una conexion). Si
 * necesita la base, abre su propio `withTenantContext(job.tenantId)`. Lanzar = fallo del intento.
 */
export type JobHandler = (job: JobContext) => Promise<void>;

/**
 * Un handler de trabajo LARGO (p. ej. una importacion que aplica miles de filas en una transaccion) declara aca cuanto puede durar
 * como maximo. Mientras corre, el runner RENUEVA su reserva (ver `createOutboxRunner`): ningun otro runner lo retoma ni se le corta
 * el tiempo a la reserva original. Sin esta declaracion, la reserva (`leaseMs`) es el tope del handler.
 */
export interface LongRunningOptions {
  /** Tope duro de toda la ejecucion (ms): pasado, se aborta `signal` y el intento falla con `HandlerTimeout`. */
  maxRuntimeMs: number;
}

export interface HandlerOptions {
  longRunning?: LongRunningOptions;
}

/** Handlers por tipo de job. Los reales (email, revalidate, admin_alert) los registran los hitos que los implementan. */
export class HandlerRegistry {
  private readonly handlers = new Map<OutboxJobType, JobHandler>();
  private readonly options = new Map<OutboxJobType, HandlerOptions>();

  register(type: OutboxJobType, handler: JobHandler, options: HandlerOptions = {}): this {
    if (this.handlers.has(type)) throw new Error(`Ya hay un handler registrado para ${type}`);
    const max = options.longRunning?.maxRuntimeMs;
    if (max !== undefined && !(Number.isFinite(max) && max > 0)) {
      throw new Error(`maxRuntimeMs de ${type} debe ser un numero positivo`);
    }
    this.handlers.set(type, handler);
    this.options.set(type, options);
    return this;
  }

  optionsOf(type: OutboxJobType): HandlerOptions {
    return this.options.get(type) ?? {};
  }

  get(type: OutboxJobType): JobHandler | undefined {
    return this.handlers.get(type);
  }

  has(type: OutboxJobType): boolean {
    return this.handlers.has(type);
  }
}
