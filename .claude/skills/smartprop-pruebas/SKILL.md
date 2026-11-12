---
name: smartprop-pruebas
description: Estándares de pruebas de SmartProp - pirámide (unitarias Vitest, integración con Postgres real y RLS vía Testcontainers, contrato contra packages/shared, suite de aislamiento, E2E Playwright con dos tenants, k6, Lighthouse y axe), entorno de pruebas con fakes, reloj inyectable y worker controlable, y cómo verificar cada rama de los diagramas L01-L13. Usar al escribir, revisar o corregir cualquier prueba de SmartProp, al cerrar una tarea o un hito, o al actualizar la matriz de trazabilidad.
---

# Pruebas en SmartProp

Documento completo: `docs/desarrollo/estrategia-pruebas.md`. Casos de origen: `docs/seguridad-validacion.md` §6. Trazabilidad: `docs/desarrollo/matriz-trazabilidad.md`.

## Qué prueba necesita cada cambio

| Cambio | Pruebas mínimas |
|---|---|
| Lógica de un servicio, utilidad, máquina de estados, clasificador | Unitaria (100 % de ramas si es máquina de estados, clasificador, corte de día, deduplicación, HMAC o webhook) |
| Schema de `packages/shared` | Un caso válido y uno inválido por regla |
| Endpoint nuevo o modificado | Integración: feliz + cada error de L01 que aplique (401, 403, 404, 409, 422) + contrato de la respuesta |
| Tabla o endpoint de tenant | Queda cubierto por la suite de aislamiento (ver skill `smartprop-aislamiento`) |
| Job del worker | Integración con `runOnce`, idempotencia (correrlo dos veces da lo mismo) y SEC-09/SEC-12 |
| Flujo visible para el usuario | E2E del caso de uso + cada rama del diagrama L que recorre |
| Pantalla nueva | E2E con viewport móvil (sin desborde) y axe |

## Reglas

1. **Postgres real con RLS** en integración y aislamiento. Nunca se mockea la base.
2. **Ningún servicio externo real.** Cada integración tiene su fake en el servidor de fakes del Compose de pruebas. Turnstile con las claves de prueba de Cloudflare. Emails leídos desde Mailpit.
3. **Tiempo controlado.** Toda lógica temporal usa `Clock`. Las pruebas mueven el reloj (endpoint interno disponible solo con `NODE_ENV=test`) y corren el worker con `runOnce`. Sin `sleep` ni esperas fijas.
4. **Dos tenants siempre** en E2E: A (`America/Argentina/Cordoba`, Premium, ES+PT) y B (`America/Sao_Paulo`, Base, ES). Toda prueba verifica también que **B no cambió**.
5. **Datos de prueba ficticios:** emails `@example.com`, teléfonos inventados, sin datos reales.
6. **Una prueba que falla no se borra, no se saltea y no se relaja.** Si parece incorrecta, se reporta con evidencia.
7. **Cada prueba nueva entra a la matriz** en la misma tarea, con el requisito, el caso de uso y las ramas que cubre.

## Cómo verificar un flujo del diseño

1. Abrí el diagrama en `docs/diagramas.md` y listá sus ramas: cada flecha con condición, cada estado, cada transición, cada bloque `alt` de las secuencias, incluidos errores y reintentos.
2. Buscá cada rama en la sección 3 de la matriz. Si falta, escribí la prueba (E2E si cruza apps; integración si es interna a la API).
3. En el E2E, nombrá el test con el ID y la rama: `E2E-02 · L02 · published → paused responde 404 y sale del sitemap`.
4. Verificá el efecto visible **y** el efecto en datos (estado en la base, evento en el outbox, email en Mailpit, entrada en `AuditLog`).
5. Compará la pantalla con el estado correspondiente de `docs/prototipo/index.html`. Reportá diferencias; no cambies el prototipo.

## Estructura de un E2E

```ts
test('E2E-01 · L03 contacto nuevo · consulta llega al panel de A y no al de B', async ({ siteA, panelA, panelB, mailpit, worker }) => {
  // 1. visitante en el sitio de A
  // 2. envía consulta con consentimiento
  // 3. worker.runOnce() procesa el outbox
  // 4. panel A muestra el lead; panel B no
  // 5. mailpit tiene 2 emails: aviso desde el dominio de A y confirmación al visitante
});
```

Las fixtures (`siteA`, `siteB`, `panelA`, `panelB`, `admin`, `mailpit`, `worker`, `clock`, `fakes`) las provee `tests/e2e/fixtures.ts`.

## `test.fail` (D21)

- Solo con un bug reportado: comentario `// BUG-<ID> <AAAA-MM-DD>` junto al `test.fail` y fila de la matriz en 🟥.
- Nunca en `apps/api/test/isolation/**` ni en casos SEC bloqueantes (SEC-01…15).
- Ningún hito se cierra con `test.fail` presente; `pnpm check:test-fail` y el CI lo verifican.

## Compuertas

Ver `docs/desarrollo/plan-desarrollo.md` §6. La suite de aislamiento y los E2E del hito en curso bloquean la integración a `main`.
