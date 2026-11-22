import { config } from "zod/v4/core";

/**
 * Unico punto de configuracion del navegador que corre ANTES de hidratar y de evaluar cualquier schema.
 *
 * Zod 4 compila los schemas de objeto con `new Function(...)` si el entorno lo permite y lo prueba con `Function("")`.
 * La CSP del sitio no admite `'unsafe-eval'` (solo en desarrollo), asi que esa prueba dispara una violacion
 * (`kEvalViolation`) aunque Zod la capture. `jitless` salta la prueba y usa el recorrido sin compilar; en formularios
 * de pocos campos la diferencia de velocidad no se nota. Solo vale en el navegador: el servidor mantiene el JIT.
 */
config({ jitless: true });
