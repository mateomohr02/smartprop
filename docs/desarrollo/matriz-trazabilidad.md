# SmartProp — Matriz de trazabilidad

> Requisito → caso de uso → prueba. La mantienen el orquestador y el qa-engineer. Un hito no se cierra con huecos en su alcance.
> Estado: ⬜ sin prueba · 🟨 prueba escrita, no verde · ✅ verde. Al iniciar el desarrollo todo está en ⬜.

## 1. Requisitos funcionales

| RF | Requisito (resumen) | UC | Pruebas | Hito | Estado |
|---|---|---|---|---|---|
| RF-01 | Búsqueda con filtros en la URL | UC-01 | E2E-01, E2E-07 | M4 | ⬜ |
| RF-02 | Lista y mapa, ubicación aproximada | UC-01 | E2E-01, E2E-Q | M4 | ⬜ |
| RF-03 | Consulta por formulario, WhatsApp o teléfono | UC-02 | E2E-01, 01b–01e | M5 | ⬜ |
| RF-04 | 404 pausada / 410 cerrada | UC-03 | E2E-02, FUN-05 | M3–M4 | ⬜ |
| RF-05 | Segundo idioma con traducciones aprobadas | UC-01 | E2E-09, FUN-07 | M4 | ⬜ |
| RF-06 | Blog con métricas por post | UC-03 | E2E-10 | M7 | ⬜ |
| RF-07 | Alta de inmueble y publicación | UC-05 | E2E-02, 02b, FUN-11 | M3 | ⬜ |
| RF-08 | Ubicación nueva en revisión | UC-05, UC-15 | E2E-08, FUN-08 | M2 | ⬜ |
| RF-09 | Lead con deduplicación, asignación y emails | UC-02 | E2E-01, 01b, FUN-01..04 | M5 | ⬜ |
| RF-10 | Carga manual de consultas | UC-08 | E2E-03 | M5 | ⬜ |
| RF-11 | Pipeline con motivo de pérdida y visitas | UC-07 | E2E-03 | M5 | ⬜ |
| RF-12 | Métricas generales y segmentadas por plan | UC-09 | E2E-07, E2E-10, MET-01..07 | M6 | ⬜ |
| RF-13 | Links con UTM | UC-10 | E2E-07 (clasificación), unit del generador | M6 | ⬜ |
| RF-14 | Usuarios: invitar y desactivar | UC-11 | E2E-04, SEC-05 | M1 | ⬜ |
| RF-15 | Suscripción en ARS y ciclo por falta de pago | UC-12 | E2E-06, SEC-03, FUN-10 | M8 | ⬜ |
| RF-16 | Alta de inmobiliaria y editor del sitio con versiones | UC-13, UC-14 | E2E-05, E2E-12 | M9 | ⬜ |
| RF-17 | Revisión de ubicaciones, errores y envíos fallidos | UC-15 | E2E-08, unit de `ErrorLog` | M2, M9 | ⬜ |
| RF-18 | Planes y precios en el sitio comercial | — | E2E-11 | M10 | ⬜ |
| RF-19 | Secciones configurables dentro del plan | UC-14 | E2E-05 | M4, M9 | ⬜ |
| RF-20 | Exportación de datos tras la baja | — | Integración de exportación | M8 | ⬜ |
| RF-21 | Plantilla de privacidad y consentimiento de cookies | — | E2E-Q (banner solo con GA4/Pixel/GTM activo) | M4 | ⬜ |

## 2. Reglas de negocio críticas

| RN | Regla | Prueba | Estado |
|---|---|---|---|
| RN-03 | Sin dominio propio no hay producción | E2E-12 | ⬜ |
| RN-05 | Una publicación cerrada no se reabre | E2E-02, unit de L02 | ⬜ |
| RN-06 | Precio obligatorio aunque esté oculto | E2E-02b | ⬜ |
| RN-07 | Un usuario pertenece a un solo tenant | SEC-01, E2E-04 | ⬜ |
| RN-10 | Días cortados en la zona horaria del tenant | MET-05, E2E-07 | ⬜ |
| RN-11 | 180 días de conservación y anonimización | Integración con reloj | ⬜ |

## 3. Ramas de los diagramas

| Diagrama | Rama | Prueba | Estado |
|---|---|---|---|
| L01 | Pública: tenant activo / suspendido (503) | Integración, E2E-06 | ⬜ |
| L01 | 401 sin token · refresh válido · refresh inválido | Integración, E2E-04 | ⬜ |
| L01 | 403 rol · 403 `SUBSCRIPTION_BLOCKED` · 403 feature | Integración, E2E-04, E2E-06, E2E-10 | ⬜ |
| L01 | 422 validación · 404 otro tenant · 409 conflicto · 500 sin detalles | Integración, SEC-01 | ⬜ |
| L02 | draft→published · published↔paused · →closed (sold/rented) · eliminar borrador · cerrada no reabre | E2E-02, unit | ⬜ |
| L03 | Bot (200 simulado) · contacto nuevo · contacto existente · falla el proveedor · API caída | E2E-01, 01b–01e | ⬜ |
| L04 | Todas las transiciones · motivo obligatorio · reabrir · anonimizar a 24 meses | E2E-03, integración con reloj | ⬜ |
| L05 | Preview/no producción descartado · bot · spam · exceso · duplicado · válido | E2E-07, MET-01, MET-02 | ⬜ |
| L06 | Resumen OK → borra crudo vencido · falla → no borra | MET-06, MET-07 | ⬜ |
| L07 | Borrador · vista previa · publicar · revalidación con reintento · rollback | E2E-05 | ⬜ |
| L08 | Sitio responde · falla y reintenta · alerta tras N fallos | Integración del worker, E2E-02 | ⬜ |
| L09 | Con / sin llamada · pago rechazado · datos incompletos · paso fallido y re-ejecución · cliente no aprueba · smoke test fallido · `active` | E2E-12, FUN-12 | ⬜ |
| L10 | CI falla · qué cambió (api / smartprop / site) · pilotos OK / falla → rollback · release | E2E-13 | ⬜ |
| L11 | Todas las transiciones con reloj, incluida la recontratación antes de los 180 días y el purgado | E2E-06, integración con reloj | ⬜ |
| L12 | Rate limit · credenciales inválidas · 2FA · usuario inactivo · tenant bloqueado / suspendido · OK | E2E-04 | ⬜ |
| L13 | Encontrada · nueva en revisión · aprobar · corregir · fusionar | E2E-08 | ⬜ |

## 4. Seguridad (bloqueantes)

| ID | Estado |
|---|---|
| SEC-01 · SEC-02 · SEC-03 · SEC-04 · SEC-05 · SEC-09 · SEC-10 · SEC-11 · SEC-12 · SEC-13 · SEC-14 | ⬜ |
| SEC-06 · SEC-07 · SEC-08 | ⬜ |
