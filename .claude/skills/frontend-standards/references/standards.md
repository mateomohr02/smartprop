# Frontend Standards — Next.js + TypeScript + shadcn/ui

Referencia completa con ejemplos de código. El `SKILL.md` de este skill es la checklist corta; este archivo es el detalle.

## Índice

1. Principios rectores
2. Estructura de carpetas
3. Nomenclatura
4. Arquitectura por módulo (público / panel, si aplica)
5. Formularios: React Hook Form + Zod + shadcn/ui
6. Cliente de API centralizado
7. Estado en el frontend
8. Componentes de UI: primitivos de shadcn
9. SEO y metadata
10. Theming multi-tenant (si aplica)
11. Testing
12. Calidad de código y tooling

---

## 1. Principios rectores

- **Un dominio, una carpeta.** Todo lo que pertenece a un dominio de negocio vive en un único módulo, compartiendo schema/tipos/actions entre las distintas superficies que lo muestren.
- **La validación vive en un schema, no en un `if` dentro del componente.** Todo formulario valida con el mismo schema de Zod que usa (o debería usar) el backend.
- **Un solo camino para hablar con la API.** Ningún componente llama `fetch()` directamente.
- **Nada de sesión ni tokens en `localStorage`.** El token vive en una cookie `httpOnly` gestionada por el servidor.
- **Usar los primitivos de la librería de componentes (shadcn/ui), no versiones armadas a mano** cuando el primitivo ya resuelve el caso.
- **Código en inglés, contenido en español** (o el idioma del negocio).

---

## 2. Estructura de carpetas

```
client/
|-- src/
|   |-- app/
|   |   |-- (public)/              # si el proyecto tiene sitio publico
|   |   `-- (panel)/               # o (app)/ — superficie autenticada
|   |-- modules/
|   |   |-- <dominio>/
|   |   |   |-- components/
|   |   |   |   |-- public/        # si aplica la separacion publico/panel
|   |   |   |   `-- panel/
|   |   |   |-- schemas/           # Zod - compartido entre superficies
|   |   |   |-- actions/           # server actions - compartido
|   |   |   `-- types/
|   |   `-- auth/
|   |-- components/
|   |   `-- ui/                    # shadcn/ui - generico, sin logica de negocio
|   |-- lib/
|   |   `-- api/
|   |       |-- server-action.ts   # cliente centralizado (cookies httpOnly)
|   |       `-- server.ts          # fetch para server components
|   |-- config/
|   |   `-- env.ts
|   `-- middleware.ts              # guard de rutas autenticadas
`-- package.json
```

Si el proyecto no distingue sitio público de panel de gestión, omitir esa subdivisión y usar `components/` plano dentro de cada módulo.

---

## 3. Nomenclatura

| Elemento | Convención | Ejemplo |
|---|---|---|
| Carpeta de módulo | kebab-case, singular, en inglés | `property`, `order` |
| Componente React | PascalCase | `PropertyForm.tsx` |
| Hook | camelCase con prefijo `use` | `usePropertyFilters.ts` |
| Server Action | camelCase + sufijo `Action` | `createPropertyAction.ts` |
| Schema de Zod | PascalCase + sufijo `Schema` | `PropertySchema` |
| Variable de entorno | `SCREAMING_SNAKE_CASE` | `NEXT_PUBLIC_API_URL` |

---

## 4. Arquitectura por módulo (público / panel, si aplica)

Cuando el mismo dominio se muestra distinto según el contexto (ej. una tarjeta de producto en el sitio público no es el mismo componente que la fila de una tabla de gestión), separar `components/public/` y `components/panel/` dentro del módulo. Lo compartido (schema, tipos, server actions) vive una sola vez en la raíz del módulo.

Si el proyecto es de una sola superficie (solo panel, o solo sitio público), esta separación no aplica — usar `components/` plano.

---

## 5. Formularios: React Hook Form + Zod + shadcn/ui

```typescript
const form = useForm<PropertySchemaType>({
  resolver: zodResolver(PropertySchema),
  defaultValues: createInitialFormState(),
});

<FormProvider {...form}>
  <TitleDescriptionFields />   {/* lee del contexto de RHF, sin prop-drilling */}
  <CategorySelector />
</FormProvider>
```

Ningún formulario maneja su estado a mano con `useState` + validación manual + prop-drilling de `errors`/`setErrors` entre componentes.

---

## 6. Cliente de API centralizado

Ningún componente ni util llama `fetch()` directo. Todo pasa por un único cliente:

```typescript
// lib/api/server-action.ts
'use server';
export async function apiAction<TResponse, TBody = unknown>(
  endpoint: string,
  options: { method?: string; body?: TBody } = {},
): Promise<TResponse> {
  // cookie httpOnly, headers comunes, refresh de token si aplica, parseo de error
}
```

---

## 7. Estado en el frontend

- **Estado de un formulario** → React Hook Form (no `useState`).
- **Estado de datos del servidor** → Server Components / Server Actions, sin duplicar en estado de cliente salvo necesidad de optimistic UI.
- **Estado compartido entre secciones no relacionadas por jerarquía** (ej. sesión, tenant activo) → un único Context liviano. Zustand (u otra librería de estado global) solo si la interactividad del cliente crece lo suficiente para justificarlo.

---

## 8. Componentes de UI: primitivos de shadcn, no versiones armadas a mano

Sidebars, diálogos, menús, tablas — se construyen con los componentes reales de la librería (`Sidebar`, `SidebarProvider`, `SidebarMenu`, `Dialog`, etc.), no con un `<div>` fijo y elementos sueltos armados a mano. Las listas de navegación o ítems repetidos son datos (un array mapeado), no un bloque de JSX copiado por cada ítem.

```typescript
<Sidebar>
  <SidebarContent>
    <SidebarMenu>
      {routes.map((route) => (
        <SidebarMenuItem key={route.href}>
          <SidebarMenuButton asChild isActive={pathname === route.href}>
            <Link href={route.href}>{route.label}</Link>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ))}
    </SidebarMenu>
  </SidebarContent>
</Sidebar>
```

---

## 9. SEO y metadata

Aplica a cualquier página con superficie pública indexable:

- **Slugs descriptivos** en URLs de contenido público (no solo un ID) — mejor posicionamiento en búsquedas long-tail.
- **ISR** (`generateStaticParams` + `revalidate`) en páginas de catálogo/detalle que no cambian a cada request.
- **`generateMetadata` dinámico** en toda página de detalle pública, con Open Graph e imagen — crítico para que compartir el link en redes/mensajería muestre una vista previa real.
- **`sitemap.ts` y `robots.ts`** generados dinámicamente a partir del contenido activo.
- **`lang` consistente** en todos los layouts; `robots: { index: false }` en cualquier layout de panel/administración, que nunca debe indexarse.

```typescript
export async function generateMetadata({ params }): Promise<Metadata> {
  const { slug } = await params;
  const item = await fetchItemDetail(slug);
  return {
    title: item.title,
    description: item.description?.slice(0, 155),
    openGraph: { title: item.title, images: [item.coverImage] },
  };
}
```

---

## 10. Theming multi-tenant (si aplica)

Si el producto es multi-tenant y cada cliente necesita su propia identidad visual, los colores de marca salen de un registro de configuración por tenant (ej. `Tenant.brandColor`), no de un `globals.css` fijo compartido por todos.

---

## 11. Testing

| Nivel | Qué cubre | Herramienta | Prioridad |
|---|---|---|---|
| Validación | Cada schema de Zod: casos válidos e inválidos | Vitest | Alta |
| Componentes | Formularios con validación | React Testing Library | Media |
| E2E | Flujos completos de usuario | Playwright | Baja (más adelante) |

---

## 12. Calidad de código y tooling

- ESLint + Prettier con configuración compartida entre backend y frontend.
- Husky + lint-staged: lint y format automáticos antes de cada commit.
- Commits convencionales (`feat:`, `fix:`, `refactor:`, `chore:`, `test:`).
- `tsconfig` con `strict: true`, sin `any` nuevos sin justificar.
