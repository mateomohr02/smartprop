# SmartProp

SaaS multi-tenant para inmobiliarias. Monorepo pnpm + Turborepo. Guia de desarrollo: `CLAUDE.md`; diseno en `docs/`.

## Requisitos

- Node 22.14.x (`.nvmrc`)
- pnpm 10.34.9 (`packageManager`)

## Comandos

| Comando             | Que hace                                 |
| ------------------- | ---------------------------------------- |
| `pnpm install`      | Instala dependencias e instala los hooks |
| `pnpm build`        | Compila todos los paquetes (Turbo)       |
| `pnpm lint`         | ESLint en todos los paquetes             |
| `pnpm typecheck`    | `tsc --noEmit` en todos los paquetes     |
| `pnpm test`         | Pruebas (Vitest) en todos los paquetes   |
| `pnpm format`       | Prettier sobre el repo                   |
| `pnpm format:check` | Verifica formato sin escribir            |

## Estructura

`apps/*` (api, site, smartprop), `packages/*` (shared, config), `tests/*` (e2e, load). Las apps y los tests se agregan en tareas posteriores.

## Commits

Convencionales, validados por commitlint: `feat`, `fix`, `refactor`, `chore`, `test`, `docs`.
