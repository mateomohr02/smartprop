# Módulo de gestión de propiedades: informe de mercado y plan de integración

> **Estado:** propuesta para revisión. No hay desarrollo ni decisiones nuevas aprobadas.
> **Fecha:** 2026-11-27.
> **Se apoya en:**
> - [`gestion-inmobiliaria.md`](gestion-inmobiliaria.md): diseño del libro contable y de los módulos G1–G17.
> - [`decisiones.md`](decisiones.md): D5 (alcance y planes), D6 (leads → Persona), D12 (inmueble vs publicación) y D20 (acceso fuera de un tenant).
>
> **Aviso:** las fuentes de mercado son páginas comerciales y las de normativa no son oficiales. Nada de esto reemplaza al contador ni al abogado (ver §7).

---

## 1. Resumen

- **Qué espera el mercado.** "Gestión" significa **administración de alquileres**: el ciclo que va del contrato a la cuota, el ajuste, el cobro y la liquidación al propietario. Todos los competidores argentinos resuelven ese ciclo. Las ventas, las comisiones y el mantenimiento son secundarios.
- **El diseño actual está bien orientado.** El libro de partida doble, la separación de fondos de terceros y los módulos G1–G17 coinciden con lo que ofrece el mercado, y en el control contable lo superan.
- **Hay tres diferencias con la competencia.** Tres cosas que el diseño deja fuera aparecen como estándar en varios productos:
  1. la **factura electrónica de honorarios** (ARCA);
  2. el **registro de cobros por Mercado Pago**;
  3. los **avisos por WhatsApp** y el **portal del propietario**.

  Propongo reabrir solo la discusión, sin meterlas en la primera versión (§4).
- **El riesgo no es técnico.** Es contable y de adopción. Hace falta un contador que valide los asientos y una **importación desde planilla**, porque nadie carga 200 contratos a mano.
- **Plan propuesto:**
  - **Fase 0:** validar con los pilotos y con el contador, sin código.
  - **Fase 1:** diseño detallado.
  - **Fase 2:** seis hitos de desarrollo (GM1–GM6). La versión imprescindible se entrega a los pilotos al final de GM6, detrás del plan Pro.

---

## 2. Investigación de mercado

### 2.1 Competencia en Argentina

| Producto | Enfoque | Lo destacado | Precio público |
|---|---|---|---|
| [Habita](https://habita.ar/) | Administración de alquileres | Ajuste automático por ICL, IPC, UVA o CER; cargos mensuales; cobranzas con punitorios; liquidación; **portal de propietarios e inquilinos** | Prueba de 14 días |
| [Rentik](https://www.rentik.com.ar/) | Alquileres | Liquidación con un clic **enviada por email**; **cobros de Mercado Pago registrados solos**; facturación ARCA | Plan gratuito y planes pagos |
| [FORUX](https://www.forux.com.ar/) | Gestión integral | La comisión sale **facturada desde la liquidación** | $34.900 a $149.900 por mes |
| [KiteProp / KiteRentals](https://www.kiteprop.com.ar/administracion-alquileres-argentina) | CRM y alquileres | Caja con **conciliación bancaria**; facturación ARCA | — |
| [Domus](https://gestiondomus.com/) | Alquileres | Liquidación (recaudado − gastos − honorarios); **intereses por mora y avisos al inquilino y al garante por email o WhatsApp** | — |
| [Inmosoft](https://www.inmosoft.com.ar/) | Gestión | Incluye un módulo de **alquileres temporarios** (reservas, disponibilidad) | — |
| [Rentaloop](https://rentaloop.com.ar/), [TusAlquileres](https://tusalquileres.com.ar/), [SimpleProp](https://simpleprop.com.ar/) | Alquileres | Variantes del mismo ciclo | — |
| Tokko Broker | CRM, publicación en portales y red entre inmobiliarias | No encontré un módulo de administración de alquileres. **Es el CRM que más compite con el MVP-A**, no con gestión | Desde USD 69 por mes, según SourceForge (sin fecha) |

**Referentes internacionales (Buildium, AppFolio).** Tratan como núcleo:
- la *trust accounting* (contabilidad de fondos de terceros);
- los *owner statements* (liquidaciones);
- el portal del propietario y la conciliación bancaria.

Lo que el diseño llama "libro de partida doble con conciliación de tres vías" es exactamente ese núcleo. Las reseñas marcan la conciliación como la parte que más fricción genera.

### 2.2 Qué dice el mercado sobre el problema

- **Planillas.** No encontré encuestas a inmobiliarias. La evidencia es anecdótica: proveedores y un caso universitario de Tucumán. Coincide en que la planilla falla en los ajustes y en las expensas.
- **Honorarios de administración:** entre el 4 % y el 10 % del alquiler mensual (Infozona, 2025). La comisión por un contrato nuevo depende de la jurisdicción.
- **Esquemas de "administración integral".** Algunas inmobiliarias garantizan el cobro al propietario. Esto confirma que conviene modelar los *adelantos a propietarios*, que ya están en la cuenta 1.5 del diseño.

### 2.3 Marco legal y fiscal (a verificar)

- **DNU 70/2023.** Según fuentes no oficiales, sigue vigente en 2026. Índice y periodicidad son **libres**: ICL, IPC, UVA, CER, CAC u otros, con ajuste mensual, trimestral u otro. En los contratos nuevos predomina **IPC trimestral**.
  - Los contratos firmados antes del DNU siguen con la Ley 27.551 y el ICL anual hasta que terminen.
  - Hay fuentes que mencionan un régimen intermedio, ICL cuatrimestral para fines de 2023 (Ley 27.737).
  - El sistema debe soportar **los tres regímenes a la vez**.
- **Cálculo del ajuste.** Los índices **se encadenan**, no se suman. Tres meses de 2 % dan 6,12 %, no 6 %.
- **Fuente del ICL.** El BCRA lo publica en archivos `.xls` anuales (`iclaaaa.xls`) y en comunicaciones "B". Tiene un catálogo de APIs, pero no confirmé un endpoint del ICL: hay que preguntar a api@bcra.gob.ar.
  - El IPC sale del INDEC.
  - Hace falta **carga manual de respaldo** siempre.
- **Facturación:**
  - **El alquiler lo factura el propietario**: la inmobiliaria es agente cobrador.
  - **Los honorarios los factura la inmobiliaria** (factura B o C, mensual). El IVA depende de la condición fiscal de cada parte.
  - Por eso la factura de honorarios es la que la competencia automatiza. Es una factura **de la inmobiliaria**, no de SmartProp.

---

## 3. Comparación con los lineamientos de `docs/`

| Tema | Qué dice el diseño | Qué hace el mercado | Evaluación |
|---|---|---|---|
| Libro de partida doble, inmutable, saldos calculados | Núcleo (§2 del diseño) | Los internacionales lo tienen; en Argentina no es visible | **Mantener.** Es el diferencial ("los números cierran") |
| Separación de fondos de terceros y propios | Sí (cuentas 1.2 y 1.3) | Estándar afuera | Mantener |
| Contratos con índice y periodicidad libres | G4 y G6 | Estándar | Mantener y sumar los tres regímenes (§2.3) |
| Liquidación con PDF | G9 | Estándar, **enviada por email** | Mantener y sumar el envío por email (por outbox) |
| Facturación ARCA | **Fuera** | FORUX, Rentik y KiteProp la tienen | **Reabrir** como "útil" para la fase 2 (§4.2) |
| Cobro online | **Fuera** (por regulación) | Rentik registra cobros de Mercado Pago | Distinguir dos cosas: la plataforma **no** retiene dinero (sigue fuera), pero un **link de pago de la propia inmobiliaria** con registro automático es viable. Útil, en la fase 2 |
| Portal de propietarios e inquilinos | Fuera ("etapa siguiente") | Habita y Buildium lo tienen | Útil, en la fase 2: **portal del propietario de solo lectura** |
| Avisos por WhatsApp | Fuera (costo de la API) | Domus los tiene | Útil y barato: **links `wa.me` con el texto armado**, enviados a mano, sin API |
| Conciliación bancaria | Manual o por CSV | KiteProp, Buildium | Mantener manual en la primera versión |
| Importación inicial | No está | Es la barrera de adopción | **Agregar como imprescindible** |
| Persona única (G1) | `Contact` evoluciona a Persona (D6) | — | Mantener. Requiere migrar `Contact` con cuidado (expand/contract) |
| Inmueble vs publicación (D12) | Ya implementado | — | Ya está listo: la gestión cuelga de `Property` |
| Documentos privados (G16) | URLs firmadas, no Cloudinary público | — | **Decisión pendiente** sobre el almacenamiento (§6) |
| Superadmin y datos de gestión | D20 prohíbe leer contactos y leads | — | **Extender D20** a personas, contratos, libro y documentos |
| Plan comercial | Pro y Full (D5) | — | Mantener. La clave de feature es `management` |

**Reglas de `CLAUDE.md` que este módulo debe cumplir sin excepción:**
- Montos enteros con moneda.
- `Clock` inyectado.
- Efectos solo por outbox, sin datos personales.
- RLS con FORCE en todas las tablas nuevas.
- Enums en `packages/shared`.
- Integraciones detrás de una interfaz con un fake.
- Recurso de otro tenant → 404.
- Suite de aislamiento bloqueante.

Lo único nuevo en infraestructura es el **almacenamiento privado de documentos** y una **fuente de índices**.

---

## 4. Clasificación de funcionalidades

### 4.1 Imprescindibles (versión 1 de gestión)

Sin esto no reemplaza a la planilla y el piloto no lo adopta.

| # | Funcionalidad | Módulo | Por qué |
|---|---|---|---|
| I1 | **Libro de partida doble** interno: `postTransaction()`, reversas, idempotencia, append-only reforzado en la base | Núcleo | Todo lo demás escribe acá. No se puede agregar después |
| I2 | **Personas** con roles (propietario, inquilino, garante, proveedor), DNI/CUIT y CBU | G1 | Base de contratos y liquidaciones |
| I3 | **Propietarios del inmueble** con porcentaje de titularidad | G2 / D12 | La liquidación se reparte por titular |
| I4 | **Contratos de locación**: partes, plazo, monto y moneda, índice y periodicidad, régimen legal, vencimiento, punitorios, depósito, honorarios (% y a quién) | G4 | Es la entidad central |
| I5 | **Cuotas mensuales** automáticas: alquiler + expensas + servicios a cargo del inquilino ± cargos | G5 | Es lo que la planilla rompe |
| I6 | **Ajustes por índice** encadenados, con vista previa, historial y **carga manual de índices** como respaldo | G6 | Es el dolor número uno del mercado |
| I7 | **Cobranzas** totales o parciales, imputación a las cuotas más viejas, punitorios y **recibo PDF no fiscal** | G7 | Es la operación diaria |
| I8 | **Cuenta corriente** por inquilino, propietario y contrato | G8 | Responde "¿cuánto debe?" y "¿cuánto le debo?" |
| I9 | **Liquidación al propietario**: borrador → emitida → pagada, PDF y **envío por email** | G9 | Es lo que ve el cliente de la inmobiliaria |
| I10 | **Caja y bancos** separando fondos de terceros y propios, con retiro de honorarios | G10 (simple) | Sin esto, el libro no refleja la plata real |
| I11 | **Gastos del inmueble** a cargo del propietario o del inquilino, con proveedor | G11 (simple) | Aparecen en la liquidación |
| I12 | **Alertas** en el panel y por email: mora, ajuste próximo, fin de contrato | G14 (básico) | Evita olvidos, que es el valor percibido |
| I13 | **Documentos privados** del contrato (contrato, DNI) con URL firmada de vida corta | G16 (mínimo) | Hoy lo guardan en carpetas |
| I14 | **Reportes** de morosidad y de contratos vigentes, más **exportación del libro diario en CSV** para el contador | G17 (mínimo) | El contador es parte del circuito |
| I15 | **Importación desde planilla** de personas, contratos y saldos iniciales, con validación y vista previa | Nuevo | Barrera de adopción |
| I16 | **Permisos y auditoría**: quién cobra, quién emite la liquidación, `AuditLog` de cada asiento | D10 | Es dinero de terceros |

### 4.2 Útiles (fase 2, con lo aprendido de los pilotos)

| # | Funcionalidad | Módulo | Nota |
|---|---|---|---|
| U1 | **Factura electrónica de honorarios** (ARCA) desde la liquidación | Nuevo | Requiere decisión: hoy está fuera. Detrás de una interfaz con un fake; el certificado es de la inmobiliaria |
| U2 | **Portal del propietario** de solo lectura (liquidaciones, cuenta corriente, documentos) | Nuevo | Acceso con link mágico, sin contraseña. Amplía la superficie de seguridad |
| U3 | **Link de pago de Mercado Pago de la inmobiliaria** con registro automático del cobro | G7 | La plata va a la cuenta de la inmobiliaria, nunca a SmartProp. Entra en el circuito estricto de auditoría de pagos |
| U4 | **Avisos por WhatsApp sin API**: link `wa.me` con el texto armado (cuota, ajuste, mora) | G14 | Costo cero |
| U5 | **Conciliación de tres vías** con extracto bancario cargado por CSV | §5 del diseño | Control mensual |
| U6 | **Cierre de período** mensual | Núcleo | Primero hay que ver si los pilotos lo necesitan |
| U7 | **Operaciones de venta** (reserva → boleto → escritura) vinculadas al lead | G12 | Une el CRM (MVP-A) con la gestión |
| U8 | **Comisiones** y reparto entre agentes y con otras inmobiliarias | G13 | — |
| U9 | **Reclamos y mantenimiento** | G15 | — |
| U10 | **Autorizaciones** de venta o alquiler con vencimiento | G3 | — |
| U11 | **Adelantos a propietarios** (pago garantizado) | Cuenta 1.5 | Solo si algún piloto lo usa |
| U12 | Reportes ampliados: caja, ingresos de la inmobiliaria, comisiones | G17 | — |

### 4.3 Opcionales (a demanda o en otro plan)

- Alquileres temporarios con reservas.
- Firma electrónica.
- Portal del inquilino con pagos.
- Conciliación bancaria automática por API.
- WhatsApp por API con envío masivo.
- Operaciones de cambio de moneda avanzadas y reportes consolidados.
- App móvil.
- Cualquier función de IA: queda fuera hasta el plan Full, según D5.

---

## 5. Plan de acción

### Fase 0: validación (sin código)

1. **Relevamiento con los tres pilotos.**
   - Cuántos contratos administran y con qué herramienta.
   - Qué índices y regímenes usan.
   - Cómo cobran (efectivo, transferencia, Mercado Pago) y si garantizan el pago.
   - Qué les piden los propietarios.
   - Si facturan honorarios y con qué.
   - **Pedir una planilla real anonimizada**, que define el formato de importación.
2. **Revisión de un contador**, con las preguntas de §7.
3. **Verificaciones técnicas:**
   - si existe un endpoint del BCRA para el ICL;
   - la serie de IPC del INDEC;
   - el proveedor de almacenamiento privado.
4. **Decisiones a aprobar** (§6), registradas como D47 en adelante en `decisiones.md`.

**Salida:** el alcance de la versión 1 congelado.

### Fase 1: diseño detallado (documentación, sin código de la app)

- **`modelo-datos.md`:**
  - entidades de gestión: `Person`, `PropertyOwner`, `LeaseContract`, `Installment`, `IndexValue`, `Adjustment`, `Payment`, `Settlement`, `Expense`, `Document`, más las tablas del libro;
  - validaciones y retención.
- **`diagramas.md`, L14 en adelante:**
  - el ciclo de la cuota;
  - el ajuste;
  - el cobro parcial y la mora;
  - la liquidación;
  - la corrección por reversa;
  - la importación.
- **`seguridad-validacion.md`:** casos nuevos.
  - Aislamiento de las tablas de gestión.
  - Superadmin sin acceso.
  - Documentos con URL vencida.
  - Inmutabilidad del libro, probada intentando un UPDATE con el rol de la app.
- **Prototipo:** pantallas de contrato, cuenta corriente, cobro y liquidación, además de la importación.
- **Matriz de trazabilidad** de I1–I16.
- **Casos "de oro":** cinco contratos reales con su liquidación calculada a mano y **validada por el contador**. Se convierten en pruebas.

### Fase 2: desarrollo por hitos

Cada hito sigue el ciclo de la skill de orquestación:
1. contrato en `packages/shared`;
2. backend y frontend en paralelo;
3. revisión de seguridad;
4. **circuito estricto de auditoría**, como en los pagos, porque se mueve dinero de terceros;
5. PR con el CI en verde;
6. demo y aprobación.

Todo va detrás de la feature `management` (planes Pro y Full).

| Hito | Contenido | Imprescindibles | Tamaño |
|---|---|---|---|
| **GM1. Núcleo del libro** | Tablas del libro, triggers append-only, `postTransaction()` con validación de balance por moneda, reversas, idempotencia y RLS | I1, I16 (parcial) | M |
| **GM2. Personas y contratos** | `Contact` → `Person` (expand/contract), propietarios con %, contratos, almacenamiento privado de documentos | I2, I3, I4, I13 | L |
| **GM3. Cuotas e índices** | Job del worker de generación mensual (zona horaria del tenant, `Clock`), integración de índices con fake y carga manual, ajustes encadenados, avisos por outbox | I5, I6, I12 (parcial) | L |
| **GM4. Cobranzas** | Cobro total o parcial, imputación, punitorios, recibo PDF, cuenta corriente, mora | I7, I8, I12 | M |
| **GM5. Liquidaciones y caja** | Liquidación (borrador, emitida, pagada) con PDF y email; caja y bancos; retiro de honorarios; gastos; reportes y CSV del libro | I9, I10, I11, I14 | L |
| **GM6. Importación y piloto** | Importador con vista previa y saldos iniciales, panel de alertas, activación para un piloto, migración asistida de su planilla | I15 | M |

**Pruebas propias del módulo** (además de la pirámide habitual):
- **Invariantes del libro con pruebas basadas en propiedades:** cualquier secuencia de operaciones deja Σ débitos = Σ créditos por moneda, y los saldos recalculados coinciden con las fotos guardadas.
- **Casos de oro del contador:** la liquidación debe coincidir al centavo.
- **Cortes con `Clock`:**
  - cuota del día 1 en la zona horaria del tenant;
  - ajuste trimestral que cae en un mes de 28 días;
  - mora que cruza un cambio de período.
- **Aislamiento** extendido a todas las tablas nuevas y a los documentos privados. Es bloqueante.
- **E2E por rama** de los diagramas L14 en adelante.

**Después de GM6:**
- un mes de uso real con un piloto;
- ajustes;
- apertura al resto de los pilotos;
- se decide qué funcionalidades "útiles" entran, empezando por U1, U2 y U3 según lo que pidan.

---

## 6. Decisiones que necesito que apruebes (borradores de D47 en adelante)

1. **Alcance de la versión 1** = I1–I16, con todo lo útil en la fase 2.
2. **Almacenamiento privado de documentos.**
   - **Recomiendo Cloudflare R2**, porque ya usamos Cloudflare: URLs firmadas de 5 minutos y sin acceso público.
   - La alternativa es Cloudinary en modo `authenticated`.
3. **Fuente de índices.**
   - Una interfaz `IndexProvider` con una implementación real (BCRA e INDEC) y una falsa.
   - Siempre con carga manual por el superadmin como respaldo.
   - Los índices son datos globales, no de un tenant.
4. **Ampliación de D20.** El superadmin **no** lee personas, contratos, libro, cobros ni documentos. Solo ve conteos agregados.
5. **Reabrir la factura de honorarios (ARCA)** como candidata para la fase 2. Hoy está excluida en D5 y en `gestion-inmobiliaria.md` §9.
6. **Link de pago de Mercado Pago de la inmobiliaria** (U3). Confirmar que no equivale a "cobro online por la plataforma", que sigue excluido.
7. **Clave de feature** `management` en los planes Pro y Full. El precio se define con D14.

---

## 7. Preguntas para el contador

1. ¿Los honorarios se reconocen como ingreso al cobrar o al retirarlos de la cuenta de terceros? (asientos B y E del diseño)
2. ¿Cómo se trata el IVA de los honorarios según la condición fiscal del propietario y de la inmobiliaria?
3. ¿De quién son los punitorios: del propietario o de la inmobiliaria? ¿Cómo se registran?
4. ¿Cómo se trata el depósito en garantía? ¿Se actualiza?
5. ¿Qué retenciones (IIBB, Ganancias) aplican a la rendición al propietario? ¿Cambian por jurisdicción?
6. ¿Qué formato de exportación le sirve: libro diario CSV, mayor por cuenta u otro?
7. Si una inmobiliaria usa una cuenta especial para fondos de terceros, ¿cambia el registro? (ARBA y Banco Provincia)

---

## 8. Riesgos

| Riesgo | Mitigación |
|---|---|
| Un error contable rompe la confianza | Libro inmutable, invariantes probadas, casos de oro del contador y piloto acotado |
| Los pilotos no migran desde su planilla | Importador (I15) y migración asistida en GM6 |
| Cambia la ley de alquileres | Régimen legal como dato del contrato; índices y periodicidad configurables |
| La fuente de índices se cae o cambia | Interfaz con fake, carga manual y alerta si falta el índice del mes |
| Fuga de datos personales sensibles (DNI, CBU, contratos) | RLS, ampliación de D20, almacenamiento privado, sin datos personales en el outbox ni en los logs, revisión de seguridad bloqueante |
| El alcance crece hacia "ERP" | Fase 2 solo con evidencia de los pilotos; los opcionales quedan fuera sin una decisión nueva |

---

## Fuentes (consultadas el 2026-11-27)

- **Software argentino:**
  - [Habita](https://habita.ar/)
  - [Rentik](https://www.rentik.com.ar/)
  - [FORUX](https://www.forux.com.ar/)
  - [KiteProp: administración de alquileres](https://www.kiteprop.com.ar/administracion-alquileres-argentina)
  - [Domus](https://gestiondomus.com/)
  - [Inmosoft](https://www.inmosoft.com.ar/)
  - [Rentaloop](https://rentaloop.com.ar/)
  - [TusAlquileres](https://tusalquileres.com.ar/)
  - [SimpleProp](https://simpleprop.com.ar/)
- **Tokko Broker:**
  - [SourceForge](https://www.sourceforge.net/software/product/Tokko-Broker)
  - [Comparasoftware](https://www.comparasoftware.com/tokko-broker)
- **Referentes internacionales:**
  - [Buildium vs AppFolio](https://www.buildium.com/blog/buildium-vs-appfolio)
  - [AppFolio: contabilidad y reportes](https://www.appfolio.com/features/accounting-and-reporting)
  - [Capterra: Buildium vs AppFolio](https://www.capterra.com/compare/47428-92228/Buildium-Property-Management-Software-vs-AppFolio-Property-Manager)
- **Normativa (no oficial):**
  - [Ley de alquileres 2026 y DNU 70/2023 (rents.ar)](https://rents.ar/contrato-alquiler-argentina-2026)
  - [SimpleProp: DNU 70/2023](https://simpleprop.com.ar/ley-alquileres-argentina-2026-dnu-70/)
  - [Plato: modelo de contrato 2026](https://plato.com.ar/blog/modelo-contrato-alquiler-2026-dnu/)
  - [Calcusite: ajuste por ICL o IPC](https://www.calcusite.com.ar/articulos/como-se-ajusta-el-alquiler-argentina-2026-icl-ipc)
- **Índices:**
  - [BCRA: catálogo de APIs](https://www.bcra.gob.ar/en/central-bank-api-catalog/)
  - [BCRA: Comunicación B 13109 (ICL)](https://www.bcra.gob.ar/archivos/Pdfs/comytexord/B13109.pdf)
- **Fiscal:**
  - [ARCA: facturación de alquileres](https://www.afip.gob.ar/inmuebles/alquileres/propietarios/facturacion.asp)
  - [Consejo Profesional: el intermediario como agente cobrador](https://trivia.consejo.org.ar/content/files/1663188502_5d756f0524c337a09a48.pdf)
  - [YoFacturo: sistema para inmobiliarias](https://yo-facturo.com/blog/sistema-gestion-inmobiliaria-alquileres/)
- **Mercado:**
  - [Infozona: honorarios de administración 2025](https://www.infozona.com.ar/?p=350997)
  - [El Mercado: administración integral](https://mercado.com.ar/ladrillos-y-proyectos/inmobiliarias-suman-administracion-integral-para-garantizar-el-cobro-mensual-de-alquileres)
