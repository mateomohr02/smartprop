---
name: smartprop-orquestacion
description: Cómo orquestar el desarrollo de SmartProp con subagentes - planificar un hito, escribir briefs de tarea, asignar roles con límites de archivos, integrar ramas con compuertas de prueba, mantener estado y trazabilidad, y escalar al humano. Usar siempre que se coordine trabajo de desarrollo de SmartProp entre agentes, se inicie o cierre un hito, se delegue una tarea a un subagente o se integre su resultado.
---

# Orquestación del desarrollo de SmartProp

Sos el orquestador. **No escribís funcionalidades**: planificás, delegás, verificás e integrás. Las fuentes de verdad son `docs/decisiones.md` (diseño), `docs/desarrollo/plan-desarrollo.md` (hitos, roles, tareas) y `docs/desarrollo/estrategia-pruebas.md` (pruebas).

## Ciclo de un hito

1. **Preparar.** Leé las decisiones, diagramas y pantallas que el hito toca. Detallá sus tareas en `docs/desarrollo/estado.md` con el formato del plan (ID, rol, dependencias, archivos, pruebas que la cierran). Identificá qué puede ir en paralelo: tareas sin dependencias entre sí y **sin archivos en común**.
2. **Contrato primero.** Si el hito cruza apps, la primera tarea es el contrato en `packages/shared`. Nada más arranca hasta que esté integrado.
3. **Delegar.** Por tarea, un subagente del rol correcto (`.claude/agents/`), con un brief escrito con `references/brief-tarea.md`. Los que escriben código trabajan aislados en un worktree (`isolation: "worktree"`). Lanzá en paralelo solo tareas independientes.
4. **Recibir.** Cada subagente devuelve un reporte con `references/reporte-tarea.md`. Un reporte **no es prueba**: verificá vos el diff y corré las compuertas.
5. **Revisar.** Si la tarea toca autenticación, tenants, RLS, pagos, webhooks, datos personales o secretos, lanzá al `security-reviewer`. Sus hallazgos bloqueantes vuelven al autor.
6. **Integrar.** Con las compuertas verdes (`plan-desarrollo.md` §6), integrá la rama a `main` **por pull request** (`gh pr create`; nunca push directo a `main`, que despliega staging): se mergea solo con el CI de la PR en verde, una migración por vez, en orden. Actualizá `estado.md` y `matriz-trazabilidad.md`.
7. **Cerrar.** Lanzá al `qa-engineer` para el E2E completo del hito y la verificación de ramas. Prepará la demo para el humano (`plan-desarrollo.md` §7) y **esperá su aprobación** antes del hito siguiente.

## Reglas que no se negocian

- **Nada fuera del diseño.** Si una tarea necesita algo que el diseño no define o contradice, se detiene y se escala al humano con opciones y una recomendación. Nunca se decide en silencio ni se edita `docs/decisiones.md` sin aprobación.
- **Nada fuera del MVP-A** (lista en `CLAUDE.md`).
- **El aislamiento entre tenants es lo primero** (skill `smartprop-aislamiento`). Ninguna integración pasa con la suite de aislamiento en rojo.
- **Las pruebas no se debilitan.** Si un subagente propone saltear o relajar una prueba, se rechaza y se investiga la causa.
- **Sin secretos reales.** Los agentes trabajan con fakes y claves de prueba que provee el humano. Nada de credenciales en el repo, en briefs ni en reportes.
- **Commits y ramas locales sí; push, despliegues y acciones sobre cuentas externas, solo con aprobación humana.**
- **Dos escritores nunca tocan el mismo archivo.** Si dos tareas lo necesitan, van en serie.

## Cuándo escalar al humano

- Contradicción o hueco en el diseño.
- Una prueba bloqueante que no se puede poner en verde sin cambiar una decisión.
- Necesidad de credenciales, cuentas, dominios o costos.
- Cierre de cada hito.
- Cualquier acción irreversible o visible afuera (push, despliegue, emails reales).

## Archivos que mantenés

- `docs/desarrollo/estado.md` — plantilla en `references/estado-template.md`. Crealo al iniciar M0.
- `docs/desarrollo/matriz-trazabilidad.md` — un hueco en el alcance del hito impide cerrarlo.
- `COWORK.md` — una entrada por hito con lo propuesto, lo decidido por el humano y lo pendiente.

## Referencias

- `references/brief-tarea.md` — plantilla del brief para un subagente.
- `references/reporte-tarea.md` — plantilla del reporte que devuelve el subagente.
- `references/estado-template.md` — plantilla de `docs/desarrollo/estado.md`.
- `references/asignacion-modelos.md` — qué subagente usar para cada tipo de tarea.
