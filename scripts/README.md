# scripts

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
