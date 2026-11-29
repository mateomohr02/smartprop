# Demo local del módulo de gestión (GM1 a GM6)

Guía breve para recorrer el módulo de gestión completo en tu PC, con datos ficticios y sin ningún servicio real. Pensada para
validar las decisiones provisorias O-42 a O-78 de `docs/decisiones.md` antes del cierre de gestión.

## Levantarla (un solo comando)

```sh
pnpm install
pnpm demo:gestion        # compila lo que falte, levanta todo y siembra (la primera vez tarda varios minutos)
```

Requiere Docker Desktop abierto. Al terminar imprime la URL del panel (`http://127.0.0.1:7403/smartprop/ingresar`), la de Mailpit
(`http://127.0.0.1:7411`) y dónde están las credenciales: **`scripts/demo/gestion/credenciales.json`** (tres usuarios del panel
con la misma contraseña de prueba, el superadmin y la clave de su 2FA). Detalle de cómo funciona y qué usa:
`scripts/demo/gestion/README.md`.

| Para…                                      | Comando                                                                      |
| ------------------------------------------ | ---------------------------------------------------------------------------- |
| Apagar (conserva los datos)                | `pnpm demo:gestion:stop`                                                     |
| Borrar solo esta demo y empezar de cero    | `pnpm demo:gestion:reset` (`--no-up`: solo borra)                            |
| Ver qué está arriba                        | `pnpm demo:gestion status`                                                   |
| Código 2FA del superadmin                  | `pnpm demo:gestion totp` (cada código sirve una vez; si falla, esperá 30 s)  |
| Regenerar la planilla para subir en vivo   | `pnpm demo:gestion sheets`                                                   |

La demo usa su propio proyecto de Docker (`smartprop-demo-gestion`), la base de puertos 7400 y su propio estado: puede convivir
con `pnpm demo` (base 7100) y no toca el Compose de pruebas ni otros contenedores.

## Qué hay cargado

**Inmobiliaria Los Álamos**, plan Pro (el primero que incluye la función `management`), con tres usuarios: **dueño** (owner),
**admin** y **vendedor** (agent). Las fechas son relativas a hoy.

- **Por la importación** (planilla de siete hojas, la misma que vas a subir en vivo pero sin errores): 13 personas (propietarios,
  inquilinos, garante, proveedores, una sociedad con CUIT), 6 inmuebles (uno con copropietarios 60/40, otro 50/50, uno sin
  contrato), 5 contratos (4 en ARS y 1 en USD; IPC, ICL y sin ajuste), 2 cuotas adeudadas del contrato de Soledad Giménez,
  saldos de propietarios en ARS y USD, 3 depósitos y 5 cajas con su saldo inicial.
- **Por los servicios reales** (API y crons del worker): cuotas del mes emitidas; cuatro cobros totales con recibo y uno parcial
  en efectivo; un gasto del propietario pagado y otro de la inmobiliaria sin pagar; una liquidación **pagada** (Ricardo
  Salvatierra), una **emitida** con su email (Beatriz Oviedo) y un **borrador** (Hugo Paz); valores de IPC cargados por el
  superadmin; ajustes por índice **propuestos** para el mes que viene; alertas de mora.

## Recorrido sugerido (≈ 40 min)

Entrá como **dueño** (`/smartprop/ingresar`). El menú de gestión está en `/smartprop/panel/gestion`. Entre paréntesis, las
decisiones provisorias para mirar en cada pantalla (la lista completa y agrupada está al final).

1. **Resumen (G1)**. Cuotas del mes por estado, facturado y cobrado por moneda, «a liquidar», alertas y accesos rápidos.
   _Mirá:_ que los números coincidan con lo que vas a ver en las otras pantallas. (O-72)
2. **Personas, inmuebles y contratos.** Abrí a Ricardo Salvatierra (CBU enmascarado), el inmueble de Duarte Quirós (copropiedad
   60/40) y el contrato de Carolina Mansilla (alquiler, índice, punitorio, honorarios, depósito). Probá la **cuenta corriente**
   del inquilino y la del propietario. (O-53, O-54)
3. **Cuotas y ajustes.** En el contrato, la solapa de cuotas (emitidas, parcial, vencidas). En **Ajustes**, los dos ajustes por
   IPC propuestos para el mes que viene: abrí uno, mirá la ventana de índices y la vista previa; podés aplicarlo, omitirlo y
   revertirlo. (O-40 y O-41 se ven acá)
4. **Cobranzas y recibo PDF.** Abrí un cobro, bajá el **recibo PDF**. Registrá uno nuevo: elegí el contrato de Soledad Giménez
   (la mora), mirá la **vista previa de imputación** (más vieja primero, punitorios) y cobrá una parte en efectivo. Después
   revertí ese cobro para ver la reversa. (O-42 a O-52, O-56)
5. **Caja y bancos y cobertura.** Saldos por caja, movimientos, un **traspaso** entre cajas y la pantalla de **cobertura** de
   fondos de terceros. (O-45, O-47, O-49, O-61, O-75)
6. **Gastos.** El arreglo de la plomería (a cargo del propietario, ya pagado) y el gasto de la inmobiliaria pendiente: pagalo
   desde «Caja chica». Probá cargar un gasto de propietario sin proveedor para ver el error. (O-64, O-66)
7. **Liquidaciones.** Abrí la **pagada** (Ricardo), la **emitida** (Beatriz) y el **borrador** (Hugo). En el borrador, excluí un
   ítem y **emitilo**; bajá el **PDF**; mirá el **email** en Mailpit (`http://127.0.0.1:7411`; el PDF no se adjunta en la demo,
   se baja desde la pantalla); **pagala** eligiendo una caja de terceros; probá **reenviar el email** y **revertir el pago**.
   (O-57 a O-62, O-65, O-67, O-68)
8. **Reportes (CSV).** Mora, contratos activos y libro diario. Probá un rango de más de 366 días en el libro diario. (O-60)
9. **Alertas.** Mora «crítica» (31 días o más) y de «aviso» del contrato de Soledad; descartá una. (O-55, O-74, O-75)
10. **Importar una planilla en vivo.** Descargá la plantilla y mirá las hojas. Subí
    `scripts/demo/gestion/planillas/planilla-para-subir-en-vivo.csv`: trae **errores a propósito** (una persona que ya existe, un
    documento mal escrito, propietarios que suman 90 %, un contrato que apunta a un inmueble inexistente, un contrato que termina
    antes de empezar). Mirá la vista previa con los errores por fila y confirmá **omitiendo las filas con error**: se crean 2
    personas, 1 inmueble y 1 contrato. Volver a subir el mismo archivo debería rechazarse como duplicado. (O-69 a O-73, O-76 a O-78)
11. **Configuración.** Punto de numeración de recibos, «el vendedor puede cobrar», días de aviso. Activá «el vendedor puede
    cobrar», entrá como **vendedor** y mirá qué ve y qué no (cajas sí, honorarios y cuentas corrientes no). (O-46, O-47, O-52, O-53)
12. **Backoffice como superadmin.** Ingresá con el superadmin (contraseña + código de `pnpm demo:gestion totp`) en
    `/smartprop/ingresar`, abrí **Inmobiliarias → Los Álamos**: la **tarjeta de gestión** con los conteos (nunca datos de
    contactos ni del libro). En **Índices** mirá los valores de IPC cargados. (O-72)

Probá también el rol **admin** (opera todo; la configuración la ve pero solo el dueño la cambia) y el **vendedor** (ve Personas,
Inmuebles, Contratos y Cobranzas, y una leyenda de que no tiene acceso al resto; cobra solo si el dueño lo activa).

## Decisiones provisorias para validar, por pantalla

Son las de `docs/decisiones.md` (ampliaciones de D48) que el humano valida al cierre de gestión; las marcadas «contador» las valida
también el contador.

**Resumen (G1)**

- **O-72** «Cuotas del mes» como conteo por estado más facturado y cobrado por moneda; «a liquidar» = suma de los saldos positivos de `2.1`.

**Personas, inmuebles, contratos y cuentas corrientes**

- **O-53** Las dos cuentas corrientes son solo de owner y admin; la del propietario muestra el Haber de `2.1` neto de honorarios.
- **O-54** Anular una cuota emitida solo sin cobros vigentes (409 `INSTALLMENT_HAS_PAYMENTS`); repetirlo siempre 409 `ALREADY_REVERSED`.

**Cobranzas y recibos**

- **O-42** La vista previa del cobro la calcula el panel con `allocatePayment`; la API recalcula todo y no confía en el cliente.
- **O-43 / O-56** Reparto por propietario de un cobro por acumulado de cada cuota, con cierre exacto al cancelar (contador).
- **O-44** El punitorio se reparte entre propietarios una vez por cobro, sobre las participaciones del contrato.
- **O-45** Cobro en efectivo contra una caja que no es de efectivo: 422 sobre `method`.
- **O-46** El vendedor con «puede cobrar» registra y ve cobros, pero no ve honorarios (`ownerShares` vacío).
- **O-48** Revertir dos veces el mismo cobro: igual motivo y nota, 200; otro motivo, 409.
- **O-49** Reversa que deja sin cobertura: el dueño puede (abre la alerta); el admin recibe 409.
- **O-50** Revertir un cobro que no es el último de su cuota recompone la cuota; los honorarios retenidos no se devuelven (contador).
- **O-51** Registrar un cobro no manda emails ni avisos.
- **O-52** Una sola numeración de recibos sin saltos por inmobiliaria; cambiar el punto de venta no la reinicia; el PDF lleva la razón social.

**Caja y bancos, cobertura**

- **O-45** Caja con nombre repetido, o desactivar una con saldo: 409.
- **O-47** El vendedor con «puede cobrar» solo lee las cajas activas con su saldo.
- **O-49 / O-75** La alerta `coverage_deficit` se abre con un solo criterio (déficit de INV-07 por moneda) en todas las vías.
- **O-61** El retiro de fondos propios solo si la cobertura de terceros no queda negativa; con déficit previo no se retira nada.

**Gastos**

- **O-64** Un gasto a cargo de la inmobiliaria exige proveedor; pagar desde caja de terceros respeta INV-07.
- **O-66** Reconocer un gasto de propietario sin saldo no se frena, pero abre la alerta de cobertura si queda negativa.

**Liquidaciones**

- **O-57** Pagar de nuevo una liquidación con el pago revertido usa un número de intento en la clave del asiento.
- **O-58** Neto cero o negativo se cierra sin caja y el negativo se arrastra a la próxima liquidación.
- **O-59** No se revierte el pago de una liquidación cuyo neto negativo ya se arrastró (409 `INVALID_TRANSITION`).
- **O-60** Reenviar el email a un propietario sin email: 422.
- **O-62** Las exclusiones del borrador se guardan en la liquidación; las partes se marcan al emitir y se liberan al anular.
- **O-65** Emitir exige que el borrador siga igual (409 `SETTLEMENT_ITEMS_TAKEN`); la liquidación anulada entrega un PDF «ANULADA».
- **O-67** La `Idempotency-Key` del pago se guarda por intento; la de un intento revertido da 409.
- **O-68** Los PDF generados por el sistema no se borran desde Documentos; reenviar el email: máximo 5 por hora.

**Reportes**

- **O-60** El libro diario de más de 366 días: 422.
- **O-53** El libro y las cuentas corrientes no son del vendedor.

**Alertas**

- **O-55** Mora: una alerta por cuota vencida con capital impago; «aviso» de 1 a 30 días, «crítica» desde 31; una descartada vuelve sola al pasar a crítica.
- **O-74** `owner_unsettled`: los días se cuentan desde el primer crédito posterior a la última liquidación emitida o pagada.
- **O-75 / O-49 / O-66** `coverage_deficit`, un solo criterio por moneda.

**Importar**

- **O-69** Un CSV con las siete hojas (`#hoja,<nombre>`); inmuebles y contratos con `codigo`; personas por documento.
- **O-70** Propietarios en la fila del inmueble (hasta 4); saldos de inquilinos como cuotas adeudadas emitidas; saldos de propietarios y cajas contra `3.1`.
- **O-71** El asiento de apertura se fecha el día de la confirmación; los cargos programados no se importan; importes sin separador de miles.
- **O-72** `failureCode` en la importación fallida.
- **O-73** Retención de los datos de las filas (se vacían al cancelar o a los 7 días); el mismo archivo no se importa dos veces.
- **O-76** Apertura por moneda con clave `import:<job>:opening:<moneda>`; confirmar dos veces: 409 `IMPORT_DUPLICATE_FILE`.
- **O-77** Aperturas de más de 100 movimientos se parten en varios asientos balanceados, todo en la misma transacción.
- **O-78** Importaciones largas: tope de 15 minutos, renovación de reserva y barrido de las colgadas a los 60 minutos.

**Configuración**

- **O-47** «El vendedor puede cobrar» habilita cobrar y leer cajas.
- **O-52** Cambiar el punto de numeración no reinicia los recibos.

**Backoffice (tarjeta de gestión)**

- **O-72** Conteos de gestión por inmobiliaria (incluye inmuebles administrados); solo conteos, nunca datos de contactos ni del libro.

## Límites conocidos de la demo

- Los emails llegan a Mailpit **sin el PDF adjunto** (el fake de Resend no reenvía adjuntos); el PDF se baja desde la pantalla.
- Los enlaces de descarga de PDF los entrega un servidor local de la demo (`https://127.0.0.1:7420`, no un bucket real). El panel
  solo acepta enlaces https, así que usa un certificado **autofirmado**: la primera vez, abrí `https://127.0.0.1:7420/health` en el
  navegador, elegí «Avanzado → Continuar» y recién ahí el botón «Descargar PDF» funciona.
- Mailpit recibe también el «resumen diario de alertas» (dueño y admin) y el aviso a soporte de índices ICL sin cargar (la demo
  solo carga IPC).
- Los valores de IPC cargados son de ejemplo (no oficiales).
- No hay sitio público de la inmobiliaria, ni Mercado Pago, ni fotos: esta demo es solo del módulo de gestión.
