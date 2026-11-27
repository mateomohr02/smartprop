import type { CashAccountKind, CashCustody, ManagementCurrency } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Caja o banco de la inmobiliaria (D47, I10; modelo de TENANT). La moneda, la clase y la custodia no cambian: un trigger deja
 * modificar solo `name` e `isActive`. Nunca se guarda el CBU completo (solo `accountLast4`). Su cuenta contable es la
 * `LedgerAccount` con `cashAccountId` = esta caja (la crea `ensureAccount`).
 */
export class CashAccountModel extends Model<
  InferAttributes<CashAccountModel>,
  InferCreationAttributes<CashAccountModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare name: string;
  declare kind: CashAccountKind;
  declare custody: CashCustody;
  declare currency: ManagementCurrency;
  declare bankName: CreationOptional<string | null>;
  declare accountLast4: CreationOptional<string | null>;
  declare isActive: CreationOptional<boolean>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof CashAccountModel {
    return CashAccountModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        name: { type: DataTypes.TEXT, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        custody: { type: DataTypes.TEXT, allowNull: false },
        currency: { type: DataTypes.TEXT, allowNull: false },
        bankName: { type: DataTypes.TEXT, allowNull: true },
        accountLast4: { type: DataTypes.TEXT, allowNull: true },
        isActive: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "CashAccount",
        modelName: "CashAccount",
        freezeTableName: true,
      },
    );
  }
}
