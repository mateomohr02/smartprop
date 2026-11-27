# Modulo `ledger` (D47, D48)

El libro de partida doble de la gestion inmobiliaria. **Es el unico camino hacia `LedgerTransaction` y `LedgerEntry`**: ningun otro modulo inserta movimientos ni guarda saldos.

- `postTransaction(ctx, input, { actorRole })`: valida (balance por moneda, cuentas del tenant, moneda de cada cuenta, fecha), es idempotente por clave (mismo contenido: `replayed`; otro contenido: `IDEMPOTENCY_CONFLICT`) y corre en la transaccion del llamador. Nunca abre una propia.
- `ensureAccount(ctx, { code, currency, personId | contractId | cashAccountId })`: crea o devuelve la sub-cuenta (solo codigos de la v1).
- `reverseTransaction(ctx, { transactionId, reasonCode, createdBy, idempotencyKey? })`: inserta la `reversal` con los movimientos al reves (L22). `ALREADY_REVERSED`, `REVERSAL_NOT_ALLOWED`.
- Lectura: `listTransactions`, `getTransaction`, `balances` (vista `LedgerBalance`), `accountMovements`, `lesseeStatement`, `ownerStatement`, `trialBalance`.
- `registerLedgerRoutes(registry, { ledger })`: declara en el registro los GET del libro bajo `/api/v1/management/ledger/*` con `feature: 'management'`. No monta nada: lo hace `modules/management` (GM1-04). No existe ningun endpoint que cree o modifique asientos.

`ctx` es el `TenancyContext` del tenant (de `withTenantContext` o del middleware de request). Los contextos `system` y `superadmin` lanzan: el libro nunca se lee fuera de un tenant (D20, D47.5).

Un asiento desbalanceado (`LedgerUnbalancedError`) es un bug del llamador: responde 500 generico y queda en `ErrorLog`; nunca llega al cliente como error de negocio.
