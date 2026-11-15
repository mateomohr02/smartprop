# scripts

## `onboard/` (paquete `@smartprop/onboard`)

Script `onboard`, smoke test y registro de liberaciones (M9-03). Procedimiento completo, esquema que espera y
checklist de puesta en produccion: `docs/desarrollo/despliegue.md`.

- `pnpm onboard <slug> [--dry-run] [--real] ...` aprovisiona un tenant paso a paso, idempotente y reanudable
  (progreso en `OnboardingRun`). Por defecto usa los fakes locales de `infra/fakes`; `--real` exige credenciales.
- `pnpm onboard:smoke <slug>` smoke test (NF-06). `pnpm release record|update|gate` registra `Deployment` y decide
  la promocion `main` -> `release`. `pnpm db:deploy` es el comando de release de la API (migraciones + particiones).
- Escribe con el rol de migraciones (`MIGRATOR_DATABASE_URL`); nunca corre dentro de la API.
- Pruebas: `pnpm --filter @smartprop/onboard test` (unitarias) y `test:integration` (Postgres real con
  Testcontainers + servidor de fakes; Docker Desktop corriendo). Entran en `pnpm test` y `pnpm test:integration`.

## `secrets-scan.mjs`

Escaneo de secretos (misma compuerta en local y en CI). Comando: `pnpm secrets`.

- `--history` agrega el historial de git (lo usa CI).
- `--install` descarga gitleaks fijado por version y verificado por SHA-256 si falta.
- Motor: gitleaks con `.gitleaks.toml`. Sin gitleaks usa un escaner interno con un subconjunto de
  patrones (solo respaldo local).
- Las excepciones son archivos exactos o lineas con un formato concreto, nunca carpetas de codigo.
  Si se cambia `.gitleaks.toml`, se alinea `SKIP_FILE` / `ENV_PLACEHOLDER_LINE` en el script.
- Los `.env.example` no tienen excepcion: se escanean completos. Las lineas `CLAVE=` vacias o con
  placeholder (`USUARIO:CLAVE`) no disparan reglas; un valor con forma de secreto se detecta. (En
  gitleaks, `paths` de una allowlist global omite el archivo entero aun con `condition = "AND"`.)

## `check-test-fail.mjs`

Chequeo de `test.fail` y pruebas saltadas (D21.5; estrategia-pruebas.md seccion 8). Comando:
`pnpm check:test-fail`. Corre en `pnpm run ci` y en el job `quality` de CI. Node puro, sin dependencias.

Recorre `**/*.{test,spec}.{ts,tsx}` (incluye `.iso.test` e `.int.test`) y todo `tests/**` (ts, tsx, js,
mjs, cjs), excluyendo `node_modules`, `.next`, `dist`, `.git`, `.turbo`, `coverage` y `.claude/worktrees`.
Falla (exit 1) si encuentra:

- `test.skip`, `it.skip`, `describe.skip`, `test.describe.skip`, `test.fixme`, `it.fixme`, `xit`, `xtest`,
  `xdescribe`: siempre.
- `test.fail` / `it.fail` sin el comentario `// BUG-<ID> <AAAA-MM-DD>` en la misma linea o en la
  anterior (ID alfanumerico, admite guiones como `BUG-QA-7`; fecha de calendario valida).
- `test.fail` en `apps/api/test/isolation/**` o en un caso SEC-01..SEC-15 (nombre del archivo, del test
  o de un `describe` que lo contiene).

Opciones:

- `--release` (o `RELEASE=1`): cualquier `test.fail` falla, aunque este bien marcado. Se usa al cerrar
  un hito: `pnpm check:test-fail --release`.
- `--root <dir>` y `--matrix <archivo>`: raiz a recorrer y matriz a cruzar (para pruebas).

Cruce con `docs/desarrollo/matriz-trazabilidad.md`: si el `BUG-<ID>` no aparece en una fila con el
semaforo rojo, o la matriz no existe, imprime un aviso (no falla).

Pruebas del script: `node --test scripts/check-test-fail.test.mjs` (archivos temporales fuera del repo).

## `run-gate.mjs`

Ejecuta una compuerta de pruebas (`integration`, `contract`, `isolation`, `e2e`, `load`) via Turborepo.
Cada workspace de `apps/`, `packages/` y `tests/` expone `test:<compuerta>` cuando tiene suites.

### `REQUIRE_TESTS=1`

- Sin la variable: una compuerta sin ninguna suite pasa con un aviso (placeholder).
- Con `REQUIRE_TESTS=1`: una compuerta sin suites **falla** (exit 1). Evita que una suite que se
  borra o se renombra deje la compuerta en verde en silencio.
- Estado actual: **no esta activada en `.github/workflows/ci.yml`**. Se activa por compuerta cuando
  existan sus suites (aislamiento y el resto: tarea M1-09), agregando al paso, por ejemplo:

  ```yaml
  - run: pnpm test:isolation
    env:
      REQUIRE_TESTS: "1"
  ```

Prueba manual: `REQUIRE_TESTS=1 node scripts/run-gate.mjs e2e` debe terminar en 1 mientras no haya suite.
