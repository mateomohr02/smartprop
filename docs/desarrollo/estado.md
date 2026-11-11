# Estado del desarrollo

**Hito en curso:** M0 (Fundaciones, cerrado a la espera de aprobación)   **Última actualización:** 2026-11-10

## Hitos
| Hito | Estado | Aprobado por el humano |
|---|---|---|
| M0 | ✅ tareas integradas; ⏳ esperando aprobación del humano | — |
| M1 | ⬜ pendiente | — |
| M2 | ⬜ pendiente | — |
| M3 | ⬜ pendiente | — |
| M4 | ⬜ pendiente | — |
| M5 | ⬜ pendiente | — |
| M6 | ⬜ pendiente | — |
| M7 | ⬜ pendiente | — |
| M8 | ⬜ pendiente | — |
| M9 | ⬜ pendiente | — |
| M10 | ⬜ pendiente | — |
| M11 | ⬜ pendiente | — |

## Tareas del hito en curso (M0)
| ID | Tarea | Rol | Rama | Depende de | Archivos | Estado | Pruebas |
|---|---|---|---|---|---|---|---|
| M0-01 | git init (rama `main`), pnpm workspaces, Turborepo, `packages/config`, Husky + lint-staged, commitlint | platform-engineer | `feat/m0-01-monorepo` | — | raíz (`package.json`, `turbo.json`, `pnpm-workspace.yaml`, `.gitignore`, `.husky/**`), `packages/config/**`, `packages/shared/` (vacío) | ✅ integrado (61bbf39) | `pnpm lint`/`typecheck` verdes en commit vacío |
| M0-02 | Docker Compose: Postgres 16 (`unaccent`, `pg_trgm`), Mailpit, servidor de fakes (MP, Vercel, Cloudinary, Resend, Georef) | platform-engineer | `feat/m0-02-compose` | M0-01 | `docker-compose*.yml`, `infra/**`, `.env.example` | ✅ integrado | `docker compose up` sano |
| M0-03 | Esqueleto `apps/api` (`env.ts` Zod, `AppError`, `catchAsync`, `sendResponse`, `/health`) | backend-engineer | `feat/m0-03-api-skeleton` | M0-01 | `apps/api/**` | ✅ integrado (cfceace) | unit + integración de `/health` |
| M0-04a | Esqueleto `apps/site` (cliente de API, `env.ts`, layout) | site-engineer | `feat/m0-04a-site-skeleton` | M0-01 | `apps/site/**` | ✅ integrado (bfc4fb3) | build verde |
| M0-04b | Esqueleto `apps/smartprop` (cliente de API, `env.ts`, layout, `noindex` en panel/admin) | panel-engineer | `feat/m0-04b-smartprop-skeleton` | M0-01 | `apps/smartprop/**` | ✅ integrado (68f03b6) | build verde |
| M0-05 | CI (GitHub Actions): lint, typecheck, unit, integración Testcontainers, escaneo de secretos, audit, caché Turbo, `turbo-ignore` | platform-engineer | `feat/m0-05-ci` | M0-01 (y 03/04 para tener qué correr) | `.github/**`, `scripts/**` | ✅ integrado | pipeline verde (validado local; no hay push) |
| M0-06 | Arnés de pruebas: Vitest, Supertest, Testcontainers, Playwright con 2 sitios + smartprop + api + worker, seed de prueba | qa-engineer (+ platform) | `feat/m0-06-harness` | M0-02..04 | `tests/**`, `apps/*/test-utils/**` | ✅ integrado | un E2E "hola mundo" por app |

## Orden y paralelismo
1. M0-01 (solo, toca la raíz).
2. En paralelo, sin archivos en común: M0-02, M0-03, M0-04a, M0-04b (cada uno en su directorio; M0-02 es el único que toca la raíz con `docker-compose*.yml`/`infra/`).
3. M0-05 (toca `.github/**`, `scripts/**`) puede arrancar apenas esté M0-01, pero cierra después de 03/04.
4. M0-06 al final.

## Bloqueos y dudas escaladas al humano
| Fecha | Tarea | Duda | Opciones | Recomendación | Respuesta |
|---|---|---|---|---|---|
| 2026-11-10 | M0-02, M0-06, integración | (RESUELTO: Docker y pnpm instalados) Docker no estaba instalado en esta máquina (`docker` no se encuentra), y Postgres real/Testcontainers/Mailpit dependen de él | A) instalás Docker Desktop (WSL2) · B) Postgres 16 nativo + Mailpit binario, sin Testcontainers (se aparta del diseño) · C) avanzar con M0-01/03/04 y pausar el resto | A | pendiente |
| 2026-11-10 | M0-01 | `pnpm` no está instalado; `corepack` sí | A) `corepack enable` + `corepack prepare pnpm@latest --activate` (modifica tu Node global) · B) usar `corepack pnpm` sin tocar el global | A, con tu OK | pendiente |

## Desvíos aceptados
| Fecha | Tarea | Desvío | Aprobado por |
|---|---|---|---|

## Deuda registrada
| Fecha | Origen | Descripción | Hito previsto |
|---|---|---|---|

## Notas de integración M0 (2026-11-10)
- Pendiente de decisión (menor): ZodError responde 400 en el esqueleto de la API; `plan-desarrollo.md` §5 habla de 422. Se alinea en M1-05 (`validateBody`) salvo que el humano indique otra cosa.
- Pendiente: mover el plugin de Next a `@smartprop/config/eslint/next` (hoy lo suma cada app); tarea menor de platform en M0-05.
- Sitio: falta migrar a `app/[locale]/` en M4 y reemplazar el envelope local por el schema de `packages/shared`.
- Panel (Next 16): el guard de M1-08 usa `proxy.ts`, no `middleware.ts`.
- Next genera `next-env.d.ts` con CRLF; agregarlo a `.prettierignore` (M0-05).

## Deuda registrada (revisión de seguridad de M0: aprobado, sin bloqueantes)
| Fecha | Origen | Descripción | Hito previsto |
|---|---|---|---|
| 2026-11-10 | M-1 | Acotar allowlists de gitleaks (`.env.example`, `dist/`, `infra/fakes`, `tests/shared`) a archivos o valores puntuales | M1 (antes de cerrar) |
| 2026-11-10 | M-2 | `noindex` fuera de producción también en la parte comercial de `apps/smartprop` + prueba | M1 (antes de cerrar) |
| 2026-11-10 | M-3 | `errorHandler`: mensaje genérico en todo 5xx; stack solo con `NODE_ENV=development`; ZodError a 422 | M1-05 |
| 2026-11-10 | B-1..B-4 | Fakes: quitar `urlencoded` y restringir `url` del webhook a loopback; `redact` en pino; CI: pasar `github.base_ref` y `matrix.app` por `env:`; `C:\Windows` en secrets-scan | M1 |
| 2026-11-10 | QA M0-06 | Fake de Resend no reenvía a Mailpit (E2E-01 lo necesita) | M5 |
| 2026-11-10 | QA M0-06 | Tenant del sitio no observable (home estática); acceder a la API con firma HMAC y tenant correcto | M4 |
| 2026-11-10 | M0-05 | `REQUIRE_TESTS=1` en los jobs de integración, contrato, aislamiento y E2E cuando existan las suites; quitar `@next/eslint-plugin-next` sin uso en `apps/site`; advertencia moderada de minimatch | M1 |
| 2026-11-10 | Seguridad | CSP en `apps/site` y `apps/smartprop` antes del blog; `trust proxy`, CSRF/SameSite | M1 / M7 |
