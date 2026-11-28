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
 * Lo que le toca a cada titular de un gasto a cargo del propietario o del inquilino (D47, I11; modelo de TENANT) y la unidad que luego
 * entra a una liquidacion como linea `expense` en negativo. `amount` es `bigint` positivo (reparto con `splitByShares`; las partes suman
 * el monto del gasto, trigger diferido). Nace sin liquidar; solo cambian `settlementId` (se marca al EMITIR la liquidacion y se libera al
 * anularla; INV-12) y `voidedAt` (una vez, solo si no esta en una liquidacion). Una parte por titular y gasto. Sin DELETE.
 */
export class ExpenseOwnerShareModel extends Model<
  InferAttributes<ExpenseOwnerShareModel>,
  InferCreationAttributes<ExpenseOwnerShareModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare expenseId: string;
  declare ownerPersonId: string;
  declare amount: bigint;
  declare settlementId: CreationOptional<string | null>;
  declare voidedAt: CreationOptional<Date | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ExpenseOwnerShareModel {
    const model = ExpenseOwnerShareModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        expenseId: { type: DataTypes.UUID, allowNull: false },
        ownerPersonId: { type: DataTypes.UUID, allowNull: false },
        amount: moneyColumn("amount"),
        settlementId: { type: DataTypes.UUID, allowNull: true },
        voidedAt: { type: DataTypes.DATE, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ExpenseOwnerShare",
        modelName: "ExpenseOwnerShare",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
