# Backend Standards — Express + TypeScript + Sequelize

Referencia completa con ejemplos de código. El `SKILL.md` de este skill es la checklist corta; este archivo es el detalle.

## Índice

1. Principios rectores
2. Estructura de carpetas
3. Nomenclatura
4. Capa de servicios
5. Response handler
6. Validación con Zod
7. Manejo de errores
8. Autenticación y manejo de sesión
9. Multi-tenancy (si aplica)
10. Variables de entorno validadas con Zod
11. Testing
12. Calidad de código y tooling

---

## 1. Principios rectores

- **Un dominio, una carpeta.** Todo lo que pertenece a un dominio de negocio (ej. `property`, `order`, `invoice`) vive en un único módulo. Nada de lógica de negocio repartida en carpetas sueltas por tipo de archivo.
- **Separar la base de datos de la API.** El modelo de Sequelize nunca viaja directo al cliente. Siempre pasa por un DTO + mapper.
- **La validación vive en un schema, no en un `if` suelto.** Todo endpoint valida sus datos con un schema de Zod.
- **Nada de sesión ni tokens en `localStorage`** (ni en ningún almacenamiento accesible desde JS de cliente). El token vive en una cookie `httpOnly`.
- **Lo que no se puede probar automáticamente, se rompe sin avisar.** Todo servicio con lógica de negocio tiene al menos un test.
- **Código en inglés, contenido en español** (o el idioma del negocio). Carpetas, archivos, variables y funciones en inglés técnico.

---

## 2. Estructura de carpetas

```
api/
|-- src/
|   |-- config/
|   |   `-- env.ts                 # validado con Zod
|   |-- db/
|   |   |-- migrations/
|   |   |-- seeders/
|   |   `-- models/                # Sequelize, una clase por archivo
|   |-- middlewares/
|   |   |-- authenticate.ts
|   |   |-- restrictTo.ts
|   |   `-- validateBody.ts
|   |-- modules/
|   |   |-- <dominio>/
|   |   |   |-- controllers/
|   |   |   |-- services/
|   |   |   |-- schemas/           # Zod
|   |   |   |-- dtos/
|   |   |   |-- mappers/
|   |   |   |-- <dominio>.router.ts
|   |   |   `-- <dominio>.types.ts
|   |   `-- auth/
|   |-- tests/
|   |   |-- unit/
|   |   `-- integration/
|   |-- utils/
|   |   |-- AppError.ts
|   |   |-- ApiResponse.ts
|   |   |-- catchAsync.ts
|   |   `-- jwt.ts
|   `-- app.ts
`-- package.json
```

Si el proyecto es multi-tenant, sumar `validateTenant.ts` y `validateSubscription.ts` en `middlewares/` — ver sección 9.

---

## 3. Nomenclatura

| Elemento | Convención | Ejemplo |
|---|---|---|
| Carpeta de módulo | kebab-case, singular, en inglés | `property`, `order` |
| DTO | PascalCase + `Request`/`Response` + `DTO` | `RequestPropertyDTO` |
| Mapper | `to` + Entidad + `Request`/`Response` + `DTO` | `toPropertyResponseDTO` |
| Schema de Zod | PascalCase + sufijo `Schema` | `PropertySchema` |
| Servicio de backend | verbo + entidad + `Service` (archivo kebab-case) | `create-property.service.ts` |
| Variable de entorno | `SCREAMING_SNAKE_CASE` | `JWT_ACCESS_SECRET` |

---

## 4. Capa de servicios

No se usa un patrón Repository completo: el ORM (Sequelize) ya cumple ese rol, y una capa extra de indirección no aporta beneficio real en la mayoría de los proyectos. Regla única: **ningún controller llama a un modelo de Sequelize directamente**. El controller solo orquesta request/response; toda consulta o regla de negocio vive en el `service` del módulo.

---

## 5. Response handler

Todo endpoint responde a través de un único helper, nunca armando el JSON a mano en el controller. Esto cierra el contrato completo de la API: éxito y error (sección 7) tienen siempre la misma forma.

```typescript
// utils/ApiResponse.ts
export interface ApiResponse<T> {
  status: 'success';
  message?: string;
  data: T | null;
}

export function sendResponse<T>(
  res: Response,
  statusCode: number,
  data: T | null,
  message?: string,
): Response {
  const body: ApiResponse<T> = { status: 'success', data };
  if (message) body.message = message;
  return res.status(statusCode).json(body);
}
```

```typescript
// property.controller.ts
export const createPropertyController = catchAsync(async (req, res) => {
  const property = await createProperty(req.body, req.tenant);
  return sendResponse(res, 201, toPropertyResponseDTO(property));
});
```

Códigos HTTP por tipo de acción:

| Acción | Código | data |
|---|---|---|
| Alta (POST crea un recurso) | 201 | el recurso creado |
| Lectura (GET) | 200 | el recurso o la lista |
| Actualización (PUT/PATCH) | 200 | el recurso actualizado |
| Baja (DELETE) | 200 | `null` |
| Acción sin recurso de retorno | 200 | `null` |

Se usa siempre `200` + `data: null` en vez de `204` sin cuerpo, para que la respuesta tenga siempre la misma forma y el cliente nunca maneje un caso especial de "sin body".

---

## 6. Validación con Zod

Un único schema de Zod por entidad. De ahí sale el tipo de TypeScript (`z.infer<typeof Schema>`), el mensaje de error que ve el usuario y la validación del endpoint.

```typescript
// property.schema.ts
export const PropertySchema = z.object({
  title: z.string().min(1, 'El título es obligatorio').max(120),
  price: z.number().positive('El precio debe ser mayor a 0'),
  operation: z.enum(['sale', 'rent']),
});

export type PropertySchemaType = z.infer<typeof PropertySchema>;
```

```typescript
// middlewares/validateBody.ts
export const validateBody = (schema: ZodSchema) =>
  catchAsync(async (req, _res, next) => {
    req.body = schema.parse(req.body);
    next();
  });
```

---

## 7. Manejo de errores

Una clase `AppError` con `statusCode`, un helper `catchAsync` que evita el try/catch repetido en cada controller, y un `errorController` centralizado que traduce errores del ORM y de JWT a respuestas HTTP consistentes.

```typescript
// utils/AppError.ts
export class AppError extends Error {
  statusCode: number;
  status: string;
  isOperational = true;

  constructor(message: string, statusCode: number) {
    super(message);
    this.statusCode = statusCode;
    this.status = `${statusCode}`.startsWith('4') ? 'fail' : 'error';
  }
}
```

```typescript
// utils/catchAsync.ts
export const catchAsync = (fn: RequestHandler) =>
  (req: Request, res: Response, next: NextFunction) =>
    Promise.resolve(fn(req, res, next)).catch(next);
```

---

## 8. Autenticación y manejo de sesión

- Access token de vida corta + refresh token de vida larga.
- El token nunca se expone a JavaScript de cliente: vive en una cookie `httpOnly`, seteada por el servidor (o un Server Action si el frontend es Next.js).
- Un middleware de framework protege rutas por prefijo (ej. `/panel`), en vez de que cada página resuelva su propia redirección.
- Ningún código de backend ni frontend lee `localStorage.getItem('token')`.

---

## 9. Multi-tenancy (si el proyecto lo requiere)

Si el proyecto sirve a múltiples clientes/organizaciones desde la misma base de código (SaaS multi-tenant), fijar un único orden posible de middlewares por tipo de ruta:

| Tipo de ruta | Orden de middlewares |
|---|---|
| Pública (visitante) | `validateTenant` → controller |
| Autenticada, cualquier usuario | `authenticate` → `validateSubscription` → `validateBody(schema)` → controller |
| Autenticada, un rol específico | `authenticate` → `restrictTo('admin')` → `validateSubscription` → `validateBody(schema)` → controller |

Si el proyecto no es multi-tenant, omitir `validateTenant`/`validateSubscription` y mantener el resto del orden.

---

## 10. Variables de entorno validadas con Zod

```typescript
// config/env.ts
const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']),
  PORT: z.coerce.number().int().positive(),
  JWT_ACCESS_SECRET: z.string().min(16),
  JWT_ACCESS_EXPIRES_IN: z.string(),
});

const parsed = EnvSchema.safeParse(process.env);
if (!parsed.success) {
  console.error(parsed.error.flatten().fieldErrors);
  throw new Error('Configuración de entorno inválida');
}
export const env = parsed.data;
```

Nunca se lee `process.env.X` suelto en el código de negocio — siempre a través de este `env` ya validado y tipado.

---

## 11. Testing

| Nivel | Qué cubre | Herramienta | Prioridad |
|---|---|---|---|
| Unitario | Services con lógica pura (cálculos, filtros, scoring) | Vitest | Alta |
| Validación | Cada schema de Zod: casos válidos e inválidos | Vitest | Alta |
| Integración | Endpoints críticos end-to-end (login, alta de un recurso) | Vitest + Supertest | Media |

```typescript
// example.service.test.ts
import { describe, it, expect } from 'vitest';
import { calculateScore } from './example.service';

describe('calculateScore', () => {
  it('da más peso al factor X que al factor Y', () => {
    const base = { x: 0, y: 10 };
    const conX = { x: 10, y: 0 };
    expect(calculateScore(conX)).toBeGreaterThan(calculateScore(base));
  });
});
```

```typescript
// example.schema.test.ts
import { describe, it, expect } from 'vitest';
import { LoginSchema } from './login.schema';

describe('LoginSchema', () => {
  it('rechaza un password de menos de 8 caracteres', () => {
    const result = LoginSchema.safeParse({ email: 'test@mail.com', password: '123' });
    expect(result.success).toBe(false);
  });
});
```

---

## 12. Calidad de código y tooling

- ESLint + Prettier con configuración compartida entre backend y frontend.
- Husky + lint-staged: lint y format automáticos antes de cada commit.
- Commits convencionales (`feat:`, `fix:`, `refactor:`, `chore:`, `test:`).
- `tsconfig` con `strict: true`, sin `any` nuevos sin justificar.
