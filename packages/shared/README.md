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
src/users     UserDto, InvitationDto, InvitationListResponse, InviteUser(Response), UpdateUser
src/auth      Login, TOTP, sesión, refresh, invitación, reseteo de contraseña
src/catalog   ubicaciones (D9), tipos/amenities/ambientes, búsqueda, alta de barrio y revisión del backoffice
src/inventory inmuebles, publicaciones, traducciones, medios, transiciones y validación de publicación
src/site      TenantSite, secciones, tema, idiomas, DTOs públicos del sitio, filtros del listado y revalidación
```

### Catálogos (`@smartprop/shared/catalog`)

- Enums en `src/enums`: `LocationKind`, `NeighborhoodReviewStatus`, `CatalogReviewAction`, `CountryCode` (`COUNTRY_CODE.AR|BR`), `CatalogSeedSource` (`georef|ibge`, `SEED_SOURCE_BY_COUNTRY`).
- DTOs de ubicación: `CountryDto`, `ProvinceDto`, `DepartmentDto`, `LocalityDto` (padre mínimo `{ id, name }`), `NeighborhoodDto` (panel, con `isOwn`) y `NeighborhoodAdminDto` (backoffice, con `aliasOfId`). Ninguno expone `createdByTenantId`.
- `GET /catalog/locations`: `LocationSearchQuerySchema` → `LocationSearchResultDto[]` (`path` va del elemento hacia el país; la UI lo une con `LOCATION_PATH_SEPARATOR`).
- `POST /catalog/neighborhoods`: `CreateNeighborhoodSchema` → `CreateNeighborhoodResponse` (`neighborhood` + `similar`).
- Backoffice (`/admin/catalog/...`): `CatalogReviewListQuerySchema` → `CatalogReviewListDto`; `ApproveCatalogItemSchema`, `CorrectCatalogNameSchema`, `MergeCatalogItemsSchema` (+ `mergeCatalogItemsSchemaFor(sourceId)` que rechaza fusionar consigo mismo) → `MergeCatalogItemsResponse`.
- Errores nuevos: `ALREADY_REVIEWED` y `MERGE_CONFLICT` (409).

### Inventario (`@smartprop/shared/inventory`)

- Enums en `src/enums` (reexportados por el subpath): `ListingStatus`, `ListingClosedReason`, `ListingTransitionTarget` (`published|paused|closed`), `ListingOperation`, `PriceCurrency`, `PropertyCondition`, `MediaType`, `ListingLocale` (`es` por defecto, `DEFAULT_LISTING_LOCALE`), `TranslationStatus`.
- Transiciones (L02, D10, D15): `LISTING_TRANSITIONS`, `nextStatusAfter(from, to)`, `canTransition(from, to, role)`, `checkTransition` (devuelve `{ ok, next }` o el motivo `LISTING_CLOSED | INVALID_TRANSITION | FORBIDDEN`) y `canDeleteListing(status, role)`. La API y el panel usan la misma regla.
- Entrada: `CreatePropertySchema`/`UpdatePropertySchema` (PUT = reemplazo completo), `DuplicatePropertySchema`, `CreateListingSchema`/`UpdateListingSchema` (el update no cambia inmueble, operación ni estado), `ListingTransitionSchema {to, reason?}`, `MediaSignRequestSchema`, `MediaRegisterSchema`, `UpdateMediaSchema`, `MediaOrderSchema`, `PropertyListQuerySchema`, `ListingListQuerySchema`.
- `validatePublishable(listing, property, media, tenant)` → `PublishError[]` (`{ field, code, message }`); `getCoverMedia` (portada = primera imagen por `position`); `slugifyTitle`.
- Salida (lista blanca): `PropertyDto`, `PropertyListItemDto`, `ListingDto`, `ListingListItemDto`, `ListingTranslationDto`, `ListingStatusHistoryDto`, `PropertyMediaDto`, `MediaSignResponseDto`, `paginatedSchema(item)` / `Paginated<T>`.
- Montos: enteros en la unidad mínima, tope `MAX_AMOUNT` (cabe en `bigint`, no en `int4`). `priceAmount` solo puede ser `null` en un borrador; publicar lo exige.
- Errores y HTTP: `PUBLISH_VALIDATION_FAILED` → 422 con `errors[{field, code, message}]`; `INVALID_TRANSITION` → 409; `LISTING_CLOSED` → 409; rol insuficiente → 403 `FORBIDDEN`; recurso de otro tenant → 404. `FieldError` suma `code` opcional.

### Sitio público (`@smartprop/shared/site`, M4-01)

- **`TenantSiteSchema`** (`draftConfig` / `publishedConfig`, L07): `schemaVersion`, `brand`, `theme`, `locales`, `contact` (teléfono y WhatsApp E.164, redes https), `tracking` (GA4, Meta Pixel, GTM; `requiresCookieConsent`), `sections[]`, `legal` (términos, privacidad con `version`, cookies). Textos planos por idioma (`localizedTextSchema`); el idioma principal es obligatorio en todo texto cargado. No lleva secretos, emails de leads ni dominio (viven en `Tenant`).
- **Secciones** (D1.1): `SECTION_REGISTRY` (`hero`, `featured_listings`, `services`, `about`, `blog_latest`) con `propsSchema` y `requiredFeature` por tipo; `SectionSchema` valida las props del tipo. Orden = orden del array, un tipo una sola vez. `visibleSections(sections, features)` = plan habilita Y tenant activa; `checkTenantSiteFeatures` es la validación de L07 al guardar (un downgrade oculta, no borra). Claves de feature en `enums` (`FEATURE_KEYS`); M8 las amplía con _expand_.
- **Tema** (D8, D18.9): `ThemeSchema` con 7 colores `#RRGGBB`, fuentes de lista cerrada y radio. `ThemeColorsSchema` rechaza los pares que no cumplen AA 4,5:1 (`THEME_CONTRAST_PAIRS`; `contrastRatio`, `checkThemeContrast`, `suggestTextColor` son puros). `themeToCssVariables` solo emite valores de un conjunto cerrado (inyectables en `:root`).
- **Idiomas** (D1.4): `SiteLocalesSchema`, `effectiveLocales` (sin `i18n` solo rige el principal), `resolveLocale`/`resolveLocalizedText` (respaldo al principal), `isTranslationPublic`/`pickPublicTranslation` ("sin traducción aprobada no se publica"; sin respaldo para publicaciones), `buildHreflangAlternates` (+ `x-default`), `resolvePublicListingAccess` (200 / 404 / 410).
- **DTOs públicos** (lista blanca; ver cabecera de `public/listing.dto.ts`): `PublicSiteDto` (`toPublicSiteDto`), `PublicListingCardDto`, `PublicListingsPageDto`, `PublicListingDetailDto`, `PublicMapDto`, `PublicLocationsDto`, `SitemapDto`, `PublicNotFoundResponse` (404 `NOT_FOUND`) y `PublicGoneResponse` (410 `LISTING_GONE`). Precio oculto → no viaja monto ni moneda; ubicación aproximada → sin dirección y con `radiusMeters: 300`; sin agente, `tenantId`, `propertyId` ni datos de leads. Las imágenes viajan como `cloudinaryId`.
- **Filtros del listado en la URL**: `parseListingFilters` (leniente, nunca lanza), `serializeListingFilters` / `canonicalListingQuery` (forma canónica, idempotente), `toPublicListingsQuery` y los schemas estrictos `PublicListingsQuerySchema`, `PublicMapQuerySchema`, `PublicLocationsQuerySchema`. Parámetros: `operacion, tipo, localidad, barrio, moneda, min, max, amb, dorm, orden, pagina`. En la URL los precios van en unidades enteras de la moneda; en la query de la API, en unidad mínima.
- **Revalidación**: `cacheTags` / `parseCacheTag` (`tenant:<id>:site|listings|sitemap|locations`, `listing:<id>`), `PUBLIC_RESOURCE_TAGS` (tags de cada recurso del sitio), `buildRevalidationTags` (L08) y `buildSiteRevalidationTags` (L07), `RevalidateRequestBodySchema` (`POST <sitio>/api/revalidate`, `Authorization: Bearer`, `Idempotency-Key`), `parseBearerToken`, `RevalidateResponseSchema`.
- El paquete no asume DOM ni Node (`lib: ES2023`): por eso el parseo de la URL no usa `URLSearchParams`.

```ts
import { LoginSchema, type UserRole } from "@smartprop/shared";
import { LoginSchema } from "@smartprop/shared/auth"; // también por subpath
```

## Sobre de respuesta

Éxito: `{ status: 'success', data, message? }`. Error: `{ status: 'fail' | 'error', message, code?, errors? }`.
`code` es un `ErrorCode` estable (por ejemplo `SUBSCRIPTION_BLOCKED` en un 403). Un recurso de otro tenant responde 404 `NOT_FOUND`, nunca 403.
