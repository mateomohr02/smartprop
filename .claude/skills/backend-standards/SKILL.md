---
name: backend-standards
description: "Standards and patterns for building Express + TypeScript + Sequelize backends - modular architecture by domain, service layer separation, a standardized response handler, Zod validation, centralized error handling (AppError/catchAsync), JWT auth with httpOnly cookies, and file/folder naming conventions. Use this skill whenever writing, reviewing, or refactoring ANY backend code in an Express + TypeScript project, including: creating a new module, controller, service, endpoint, middleware, DTO, or mapper; fixing inconsistent API responses; adding validation; or setting up authentication, multi-tenancy, or environment config. Applies regardless of the specific project or domain."
---

# Backend Standards (Express + TypeScript + Sequelize)

Checklist operativa. Para el detalle completo con ejemplos de código, leer `references/standards.md` (te dice a qué sección ir según lo que estés haciendo).

## Reglas no negociables

- Un dominio de negocio = un módulo en `src/modules/<dominio>/` con `controllers/ services/ schemas/ dtos/ mappers/ <dominio>.router.ts`.
- Ningún controller llama a un modelo del ORM directamente — solo orquesta request/response; la lógica de negocio vive en `services/`.
- Toda respuesta pasa por un helper `sendResponse()` único — nunca se arma el JSON de la respuesta a mano en cada controller.
- Todo endpoint valida su body con un schema de Zod vía middleware (`validateBody`), nunca con `if`s sueltos.
- Errores: una clase `AppError` + helper `catchAsync` + un `errorController` centralizado — nunca try/catch manual repetido por controller.
- Auth: access token + refresh token, sesión en cookie `httpOnly` — nunca en `localStorage` ni expuesta a JS de cliente.
- Variables de entorno: un schema de Zod en `config/env.ts` que valida `process.env` una sola vez al arrancar — nunca `process.env.X` leído suelto en código de negocio.
- Nomenclatura: carpetas kebab-case en inglés; DTOs `Request/ResponseXxxDTO`; mappers `toXxxResponseDTO`; servicios `verbo-entidad.service.ts`.
- Si el proyecto es multi-tenant: todo endpoint respeta el orden de middlewares según el tipo de ruta (pública / autenticada / con rol específico) — ver `references/standards.md` sección 9.

## Antes de dar por terminado un endpoint o módulo

- [ ] ¿El controller solo orquesta request/response, sin llamar directo al ORM?
- [ ] ¿Existe un schema de Zod para el body y se usa vía `validateBody`?
- [ ] ¿El modelo de base de datos nunca sale directo hacia el cliente sin pasar por un DTO + mapper?
- [ ] ¿La respuesta pasa por `sendResponse`, con el código HTTP correcto según el tipo de acción?
- [ ] ¿Ningún dato de sesión se guarda en `localStorage` ni se expone al cliente fuera de una cookie `httpOnly`?
- [ ] ¿Los nombres de archivos y carpetas siguen la convención (ver referencia, sección 3)?
- [ ] ¿Hay al menos un test para la lógica de negocio nueva (service o schema)?
- [ ] ¿`tsconfig strict` sigue en `true` y no se agregó ningún `any` sin justificar?

## Cuándo ir a `references/standards.md`

- Creando el primer endpoint de un módulo nuevo → secciones 2 (estructura) y 4 (capa de servicios).
- Escribiendo cualquier controller → sección 5 (response handler), para la firma exacta de `sendResponse`.
- Validando datos de entrada → sección 6 (Zod).
- Manejo de errores → sección 7.
- Autenticación o sesiones → sección 8.
- Proyecto multi-tenant → sección 9.
- Definiendo variables de entorno → sección 10.
- Escribiendo tests → sección 11.

No dupliques el contenido de la referencia en tu razonamiento — leela cuando la necesites en vez de asumir la firma exacta de una función.
