# Demo del hito M3 · Inventario

> Guion de cierre (plan de desarrollo §7). M3 trae las pantallas **P2** (lista de propiedades) y **P3** (alta y edición) del panel, el API de inventario y la revalidación por outbox. El sitio público llega en M4.

## Qué quedó construido

| Pieza | Qué hace |
|---|---|
| API de inmuebles y publicaciones | Alta, edición, listado, baja y duplicado. Máquina de estados L02 (borrador, publicada, pausada, cerrada) con historial; una cerrada no se reabre. Validación de publicación (matrícula del tenant, localidad, precio, portada con texto alternativo). Roles D10/D22: el agente pausa y reactiva; cerrar y eliminar son de owner y admin. |
| Medios | Firma de subida restringida a la carpeta del tenant, formatos firmados, registro, orden, texto alternativo y borrado; Cloudinary detrás de una interfaz con implementación falsa para pruebas. |
| Revalidación (L08) | Cada cambio encola un trabajo (solo IDs) que el worker entrega al sitio con tags del tenant; reintentos, alerta al agotarse. |
| Barrios fusionados | Tras fusionar barrios, el worker reasigna los inmuebles de cada tenant (una transacción por tenant). |
| Barrido de huérfanos | Job que elimina subidas no registradas dentro de la carpeta del tenant. |
| Panel P2 / P3 | Lista con filtros y paginación; alta y edición en tres pasos (inmueble, publicación, fotos); ubicación con búsqueda y "barrio nuevo"; fotos ordenables; guardar borrador, duplicar, publicar y transiciones. |
| Pool de conexiones | El límite de frecuencia usa un pool propio: ya no hay bloqueo por ráfagas de escrituras. |

## Cómo ver la demo

Requisitos: Docker Desktop corriendo, Node y pnpm.

```bash
pnpm install
pnpm test:e2e
```

El E2E levanta Postgres real, siembra dos inmobiliarias y el superadmin, arranca la API y el panel, y recorre E2E-02 (L02 y L08), E2E-08 (barrio correcto tras fusión) y el camino de fotos contra un Cloudinary falso por HTTP. Para verlo a mano: iniciá sesión en el panel como owner de una inmobiliaria sembrada, andá a Propiedades y cargá una propiedad.

## Qué esperar

1. **Alta en P3:** tres pasos; sin los datos obligatorios, "Publicar" muestra el error por campo (matrícula, localidad, precio, portada).
2. **Fotos:** subir, ordenar, texto alternativo; la portada con texto alternativo habilita publicar.
3. **Estados:** publicar, pausar, reactivar; cerrar pide confirmación y no se reabre. Un agente no ve "cerrar" ni "eliminar" (el API responde 403 igual).
4. **Aislamiento:** una propiedad de otra inmobiliaria da "No encontramos esta propiedad", igual que si no existiera.
5. **Barrio nuevo y fusión:** el barrio propuesto por una inmobiliaria solo lo ve ella; al fusionarlo, su propiedad queda en el barrio destino.
6. **Revalidación:** cada cambio de una publicada genera un trabajo; si el sitio falla, reintenta y al agotarse deja un aviso.

## Qué NO existe todavía

- Páginas públicas del sitio, `/api/revalidate` del sitio, 404/410 y sitemap (M4): FUN-05 y FUN-06 en su parte "sitio" quedan pendientes.
- Columnas "Visitas 30d" y "Leads" de P2 (M5/M6); mapa con pin arrastrable; autoguardado; copiar fotos al duplicar.
- Email real de avisos (M5), pantallas B2/B3 del backoffice (M9).
- Textos del panel como constantes en español (sin `next-intl`), igual que el resto del panel.
