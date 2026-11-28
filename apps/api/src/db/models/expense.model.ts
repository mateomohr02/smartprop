import type {
  ExpenseCategory,
  ExpenseChargedTo,
  ExpenseStatus,
  ManagementCurrency,
  ReversalReasonCode,
} from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";
import { withoutBulkSideEffects } from "./bulk-update.js";
import { moneyColumn } from "./money-column.js";

/**
 * Gasto de un inmueble (D47, I11; modelo de TENANT). `chargedTo` decide quien lo soporta: `owner` y `lessee` (partes por titular en
 * `ExpenseOwnerShare`, cuenta `2.1`) o `agency` (gasto propio, `5.2`). `amount` es `bigint` en la unidad minima de `currency`. Nace
 * `registered`; solo pasa a `paid` (caja de la custodia que corresponde) o a `void` (trigger); uno anulado es inmutable. `idempotencyKey`
 * (unica por tenant) y `requestHash` (SHA-256 del cuerpo canonico) detectan el reintento. El motivo de la anulacion vive aca, nunca en el
 * libro ni en `AuditLog`. Sin DELETE ni datos personales (el proveedor es una referencia a `Person`).
 */
export class ExpenseModel extends Model<
  InferAttributes<ExpenseModel>,
  InferCreationAttributes<ExpenseModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare chargedTo: ExpenseChargedTo;
  declare propertyId: CreationOptional<string | null>;
  declare contractId: CreationOptional<string | null>;
  declare supplierId: CreationOptional<string | null>;
  declare category: ExpenseCategory;
  declare description: string;
  declare amount: bigint;
  declare currency: ManagementCurrency;
  /** Dia de negocio (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare incurredOn: string;
  declare status: CreationOptional<ExpenseStatus>;
  declare paidOn: CreationOptional<string | null>;
  declare paidCashAccountId: CreationOptional<string | null>;
  declare registerTransactionId: string;
  declare payTransactionId: CreationOptional<string | null>;
  declare idempotencyKey: string;
  declare requestHash: string;
  declare voidedAt: CreationOptional<Date | null>;
  declare voidReasonCode: CreationOptional<ReversalReasonCode | null>;
  declare voidNote: CreationOptional<string | null>;
  declare createdBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ExpenseModel {
    const model = ExpenseModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        chargedTo: { type: DataTypes.TEXT, allowNull: false },
        propertyId: { type: DataTypes.UUID, allowNull: true },
        contractId: { type: DataTypes.UUID, allowNull: true },
        supplierId: { type: DataTypes.UUID, allowNull: true },
        category: { type: DataTypes.TEXT, allowNull: false },
        description: { type: DataTypes.TEXT, allowNull: false },
        amount: moneyColumn("amount"),
        currency: { type: DataTypes.TEXT, allowNull: false },
        incurredOn: { type: DataTypes.DATEONLY, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "registered" },
        paidOn: { type: DataTypes.DATEONLY, allowNull: true },
        paidCashAccountId: { type: DataTypes.UUID, allowNull: true },
        registerTransactionId: { type: DataTypes.UUID, allowNull: false },
        payTransactionId: { type: DataTypes.UUID, allowNull: true },
        idempotencyKey: { type: DataTypes.TEXT, allowNull: false },
        requestHash: { type: DataTypes.TEXT, allowNull: false },
        voidedAt: { type: DataTypes.DATE, allowNull: true },
        voidReasonCode: { type: DataTypes.TEXT, allowNull: true },
        voidNote: { type: DataTypes.TEXT, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "Expense",
        modelName: "Expense",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
