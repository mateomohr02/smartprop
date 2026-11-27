import type {
  LedgerSourceType,
  LedgerTransactionKind,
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

/**
 * Asiento del libro (D47; modelo de TENANT). APPEND-ONLY: el rol `app` solo tiene `SELECT` e `INSERT`, y un trigger lanza ante
 * cualquier `UPDATE`, `DELETE` o `TRUNCATE`. Sin `updatedAt`. Solo `postTransaction()` (modulo `ledger`) lo escribe. `txid` lo fija
 * la base (`txid_current()`); no se envia. Guarda IDs y codigos, nunca texto libre ni datos personales.
 */
export class LedgerTransactionModel extends Model<
  InferAttributes<LedgerTransactionModel>,
  InferCreationAttributes<LedgerTransactionModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare kind: LedgerTransactionKind;
  /** Dia de negocio (`date` sin zona horaria, `YYYY-MM-DD`). */
  declare occurredOn: string;
  declare sourceType: LedgerSourceType;
  declare sourceId: string;
  declare idempotencyKey: string;
  declare reversesTransactionId: CreationOptional<string | null>;
  declare reasonCode: CreationOptional<ReversalReasonCode | null>;
  declare createdBy: CreationOptional<string | null>;
  /** `bigint` de Postgres llega como texto; lo completa la base. */
  declare txid: CreationOptional<string>;
  declare createdAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof LedgerTransactionModel {
    return LedgerTransactionModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        occurredOn: { type: DataTypes.DATEONLY, allowNull: false },
        sourceType: { type: DataTypes.TEXT, allowNull: false },
        sourceId: { type: DataTypes.UUID, allowNull: false },
        idempotencyKey: { type: DataTypes.TEXT, allowNull: false },
        reversesTransactionId: { type: DataTypes.UUID, allowNull: true },
        reasonCode: { type: DataTypes.TEXT, allowNull: true },
        createdBy: { type: DataTypes.UUID, allowNull: true },
        txid: { type: DataTypes.BIGINT, allowNull: true },
        createdAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "LedgerTransaction",
        modelName: "LedgerTransaction",
        freezeTableName: true,
        updatedAt: false,
      },
    );
  }
}
