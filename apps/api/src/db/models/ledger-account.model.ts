import type {
  LedgerAccountCode,
  LedgerAccountType,
  LedgerNormalBalance,
  ManagementCurrency,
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
 * Cuenta del plan de cuentas de un tenant (D47; modelo de TENANT). Una cuenta = un codigo + una moneda + la sub-cuenta que el
 * codigo exige (persona, contrato o caja). La crea solo `ensureAccount()` del modulo `ledger`. Un trigger deja cambiar solo
 * `isActive`; nunca se borra. `personId` y `contractId` no tienen FK hasta la migracion 064 (`Person` y `LeaseContract`).
 */
export class LedgerAccountModel extends Model<
  InferAttributes<LedgerAccountModel>,
  InferCreationAttributes<LedgerAccountModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare code: LedgerAccountCode;
  declare type: LedgerAccountType;
  declare normalBalance: LedgerNormalBalance;
  declare currency: ManagementCurrency;
  declare personId: CreationOptional<string | null>;
  declare contractId: CreationOptional<string | null>;
  declare cashAccountId: CreationOptional<string | null>;
  declare isActive: CreationOptional<boolean>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof LedgerAccountModel {
    return LedgerAccountModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        code: { type: DataTypes.TEXT, allowNull: false },
        type: { type: DataTypes.TEXT, allowNull: false },
        normalBalance: { type: DataTypes.TEXT, allowNull: false },
        currency: { type: DataTypes.TEXT, allowNull: false },
        personId: { type: DataTypes.UUID, allowNull: true },
        contractId: { type: DataTypes.UUID, allowNull: true },
        cashAccountId: { type: DataTypes.UUID, allowNull: true },
        isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "LedgerAccount",
        modelName: "LedgerAccount",
        freezeTableName: true,
      },
    );
  }
}
