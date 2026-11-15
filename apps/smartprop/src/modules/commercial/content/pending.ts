/**
 * Marca de contenido que falta. Todo texto comercial que no esta definido en `docs/` lleva esta marca y se
 * reemplaza antes de publicar. En produccion (`VERCEL_ENV=production`) el layout comercial se niega a
 * renderizar mientras quede alguna marca o los precios sean de prueba (ver `readiness.ts`).
 */
export const PENDING = "[A COMPLETAR]";
