# Qué subagente usar

| Tipo de tarea | Subagente | Aislamiento | Notas |
|---|---|---|---|
| Monorepo, CI, Docker, script `onboard`, despliegue | `platform-engineer` | worktree | Toca archivos raíz: nunca en paralelo con otra tarea que toque la raíz |
| Schemas Zod, DTOs, enums, features, `TenantSite` | `contracts-engineer` | worktree | Siempre antes que backend y frontends del mismo hito |
| Módulo de la API, migración, job, integración con fake | `backend-engineer` | worktree | Una instancia por módulo; migraciones en serie |
| Plantilla del sitio de la inmobiliaria | `site-engineer` | worktree | |
| Panel, backoffice, sitio comercial | `panel-engineer` | worktree | |
| E2E, suite de aislamiento, k6, Lighthouse, axe, matriz | `qa-engineer` | worktree | No toca código de las apps; reporta bugs |
| Revisión de cambios sensibles | `security-reviewer` | sin worktree (solo lectura) | Bloqueante |
| Búsqueda amplia en el código o los docs | `Explore` | — | Para no llenar el contexto del orquestador |

Los subagentes heredan el modelo de la sesión del orquestador salvo que el humano indique otro.
