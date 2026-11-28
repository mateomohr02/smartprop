import type { InstallmentLineKind } from "@smartprop/shared";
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
 * Linea de una cuota (D47, I5; modelo de TENANT). `amount` va CON SIGNO (un `discount` es negativo) y es nulo solo en una cuota en
 * borrador (D48 O-36: disparador diferido). Las lineas se editan y se borran solo mientras la cuota es borrador; al emitirla quedan
 * inmutables (trigger). `reimbursesExpenseId` no tiene FK hasta que exista `Expense` (GM5). Sin datos personales en `description`.
 */
export class InstallmentLineModel extends Model<
  InferAttributes<InstallmentLineModel>,
  InferCreationAttributes<InstallmentLineModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare installmentId: string;
  declare position: number;
  declare kind: InstallmentLineKind;
  declare description: string;
  declare amount: CreationOptional<bigint | null>;
  declare templateId: CreationOptional<string | null>;
  declare reimbursesExpenseId: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof InstallmentLineModel {
    const model = InstallmentLineModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        installmentId: { type: DataTypes.UUID, allowNull: false },
        position: { type: DataTypes.SMALLINT, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        description: { type: DataTypes.TEXT, allowNull: false },
        amount: moneyColumn("amount", { allowNull: true }),
        templateId: { type: DataTypes.UUID, allowNull: true },
        reimbursesExpenseId: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "InstallmentLine",
        modelName: "InstallmentLine",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
