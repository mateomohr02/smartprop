# Demo del hito M2 · Catálogos y ubicaciones

> Guion de cierre (plan de desarrollo §7). M2 no tiene pantallas nuevas: el panel de catálogo (P3) llega en M3 y el backoffice (B3) en M9. Lo que se demuestra es la **API** y las **pruebas**, que recorren el flujo completo contra una base real.

## Qué quedó construido

| Pieza | Qué hace |
|---|---|
| Catálogos globales (migración 013) | País, provincia, departamento, localidad, barrio, tipos de inmueble, amenities y tipos de ambiente. Tablas compartidas por todas las inmobiliarias, con RLS: los tenants solo leen; solo el superadmin escribe. |
| Seed de Argentina | Entre Ríos, Santa Fe, Córdoba y Misiones: 4 provincias, 79 departamentos, 1.225 localidades (snapshot versionado de Georef). **Brasil queda fuera de M2** (decisión del 2026-11-12; se carga en otro hito). |
| `GET /catalog/locations?q=` | Búsqueda tolerante a acentos, mayúsculas y errores de tipeo, con alias. |
| `POST /catalog/neighborhoods` | Una inmobiliaria propone un barrio nuevo. Queda `pending_review`, lo puede usar de inmediato y **solo ella** (y el superadmin) lo ve. Si ya existe uno igual, devuelve el existente. Cuota de 50 pendientes y límite de frecuencia. |
| Backoffice (`/admin/catalog/...`) | Bandeja de pendientes, **aprobar**, **corregir** el nombre y **fusionar** con alias (la búsqueda por el nombre viejo sigue funcionando). Aprobar deja el barrio sin rastro de quién lo creó. |

## Cómo ver la demo

Requisitos: Docker Desktop corriendo, Node y pnpm.

```bash
pnpm install
pnpm test:e2e
```

El E2E levanta un Postgres real, siembra Argentina y dos inmobiliarias más el superadmin con 2FA, arranca la API y recorre el caso E2E-08 (ver abajo). Para ver solo la parte de catálogo, abrí el archivo `tests/e2e/specs/` del catálogo y mirá la secuencia de pasos.

## Qué se prueba (E2E-08) y qué esperar

1. **Búsqueda tolerante:** un agente busca "cordoba", "concepcion del uruguay", "parana": devuelve las localidades correctas con su camino (departamento · provincia · país).
2. **Alta de un barrio:** el agente de la inmobiliaria A propone un barrio nuevo → queda pendiente, lo encuentra en su búsqueda enseguida y repetirlo no lo duplica.
3. **Aislamiento (FUN-08):** la inmobiliaria B no ve el barrio de A ni en la búsqueda ni entre los parecidos, y puede proponer el mismo nombre sin error ni pista de que A lo tiene.
4. **Aviso al superadmin:** cada alta deja un aviso (solo identificadores) y el superadmin lo ve en la bandeja con el creador únicamente como `slug`.
5. **Aprobar:** el superadmin aprueba el barrio de A; otra inmobiliaria lo ve como aprobado **sin ninguna pista del creador**; A lo sigue viendo; aprobarlo de nuevo da 409.
6. **Caso "Centro":** tres inmobiliarias proponen "Centro" en la misma localidad. Se aprueba uno y los otros dos se **fusionan** como alias: la búsqueda "centro" devuelve un solo resultado y la búsqueda por el nombre viejo apunta al barrio destino.
7. **Corregir y permisos:** corregir un nombre mantiene el barrio pendiente; owner, admin y agente reciben 403 en las rutas de administración; sin sesión, 401.

## Qué NO existe todavía

- Pantallas de catálogo (P3 en M3) y backoffice (B3 en M9).
- Que "la publicación quede en el barrio correcto" tras una fusión: necesita propiedades y publicaciones (M3). La fusión ya tiene el mecanismo de reasignación listo.
- El envío real de los avisos por email (llega con la integración de email, M5). Hoy un manejador provisional los registra sin enviar nada.
- Brasil (Santa Catarina, Rio Grande do Sul y Paraná).
