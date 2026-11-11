# @smartprop/shared

Contrato único entre la API, el sitio y el panel: schemas Zod, DTOs de respuesta y enums de dominio.
Solo depende de Zod y TypeScript (ningún framework).

## Convención

- Un schema por archivo, nombrado `<nombre>.schema.ts` (entrada y respuestas); los DTOs de salida van en `<nombre>.dto.ts` y los enums de dominio en `<nombre>.enum.ts`.
- Cada archivo exporta el schema (`XxxSchema`) y su tipo inferido con `z.infer` (`Xxx`). No se escriben tipos a mano.
- Los enums se definen una sola vez: constante `as const` (`USER_ROLES`), schema (`UserRoleSchema`) y tipo (`UserRole`). La base de datos usa texto + `CHECK` con los mismos valores.
- Mensajes de error en español. Montos como enteros en la unidad mínima.
- Los DTOs de salida son una lista blanca de campos: nunca declaran campos sensibles (`passwordHash`, `totpSecretEnc`, `revalidateSecretEnc`, `tokenHash`). Zod descarta lo que no está declarado.
- Cada regla de validación tiene un test con un caso válido y uno inválido, junto al schema (`*.test.ts`).
- Cambios incompatibles solo con _expand/contract_ (D4): primero se agrega, después se migran los consumidores y recién entonces se quita.

## Estructura e imports

```
src/enums     roles, estados, outbox, roles de base de datos, códigos de error
src/common    email, contraseña nueva, token opaco
src/http      sobre de respuesta: apiSuccessSchema, ApiFail, ApiError
src/tenants   slug, zona horaria, TenantDto
src/users     UserDto, InviteUser, UpdateUser
src/auth      Login, TOTP, sesión, refresh, invitación, reseteo de contraseña
```

```ts
import { LoginSchema, type UserRole } from "@smartprop/shared";
import { LoginSchema } from "@smartprop/shared/auth"; // también por subpath
```

## Sobre de respuesta

Éxito: `{ status: 'success', data, message? }`. Error: `{ status: 'fail' | 'error', message, code?, errors? }`.
`code` es un `ErrorCode` estable (por ejemplo `SUBSCRIPTION_BLOCKED` en un 403). Un recurso de otro tenant responde 404 `NOT_FOUND`, nunca 403.
