---
name: frontend-standards
description: "Standards and patterns for building Next.js + TypeScript + shadcn/ui frontends - module architecture (optionally split by public/panel surfaces), React Hook Form + Zod forms, a centralized API client, state management rules (when to use useState vs Context vs a global store), shadcn/ui primitives usage, SEO metadata patterns, and file/folder naming conventions. Use this skill whenever writing, reviewing, or refactoring ANY frontend code in a Next.js + TypeScript + shadcn/ui project, including: creating a new page, component, form, module, or hook; fixing inconsistent state or fetch patterns; building a sidebar, dialog, or navigation; or setting up metadata/SEO. Applies regardless of the specific project or domain."
---

# Frontend Standards (Next.js + TypeScript + shadcn/ui)

Checklist operativa. Para el detalle completo con ejemplos de código, leer `references/standards.md` (te dice a qué sección ir según lo que estés haciendo).

## Reglas no negociables

- Un dominio de negocio = un módulo en `src/modules/<dominio>/`, compartiendo `schemas/ actions/ types/` entre las superficies que lo muestren.
- Ningún componente ni util llama `fetch()` directo — todo pasa por un cliente de API centralizado (`apiAction` / equivalente).
- Todo formulario usa React Hook Form + `zodResolver` con un schema de Zod — nunca `useState` manual + validación a mano + prop-drilling de `errors`/`setErrors`.
- Nada de sesión ni tokens en `localStorage` — la sesión vive en una cookie `httpOnly` gestionada por el servidor.
- Sidebars, diálogos, menús y navegación se construyen con los primitivos reales de shadcn/ui (`Sidebar`, `Dialog`, etc.), no con `<div>`s armados a mano cuando el primitivo ya resuelve el caso. Las listas de navegación son datos (array mapeado), no JSX copiado por ítem.
- Estado: formularios con React Hook Form, datos del servidor en Server Components/Actions, y un Context liviano (no una librería de estado global) para lo compartido entre secciones — salvo que la interactividad del cliente justifique más.
- Toda página pública de detalle (producto, post, listing) tiene `generateMetadata` propio con Open Graph; toda página de panel/administración tiene `robots: { index: false }`.
- Nomenclatura: carpetas kebab-case en inglés; componentes PascalCase; hooks `useAlgo`; server actions `algoAction`; schemas `AlgoSchema`.

## Antes de dar por terminado un componente, página o formulario

- [ ] ¿El formulario usa React Hook Form + Zod, sin estado manual ni prop-drilling de errores?
- [ ] ¿Ningún fetch directo? ¿Todo pasa por el cliente de API centralizado?
- [ ] ¿Ningún dato de sesión (token, id de tenant/organización) se guarda en `localStorage`?
- [ ] ¿El sidebar/menú/diálogo usa el primitivo de shadcn/ui correspondiente, no una versión armada a mano?
- [ ] Si es una página pública de detalle: ¿tiene `generateMetadata` con Open Graph? ¿La URL usa un slug descriptivo?
- [ ] Si es una página de panel: ¿tiene `robots: { index: false }`?
- [ ] ¿Los nombres de archivos y componentes siguen la convención (ver referencia, sección 3)?
- [ ] ¿`tsconfig strict` sigue en `true` y no se agregó ningún `any` sin justificar?

## Cuándo ir a `references/standards.md`

- Organizando un módulo nuevo o decidiendo dónde va un componente → secciones 2 y 4.
- Construyendo un formulario → sección 5 (React Hook Form + Zod + shadcn).
- Llamando a la API desde un componente → sección 6.
- Decidiendo dónde vive un estado → sección 7.
- Construyendo un sidebar, diálogo o navegación → sección 8.
- Trabajando en una página pública indexable → sección 9 (SEO y metadata).
- Proyecto multi-tenant con theming por cliente → sección 10.
- Escribiendo tests de componentes → sección 11.

No dupliques el contenido de la referencia en tu razonamiento — leela cuando la necesites en vez de asumir la firma exacta de un helper o componente.
