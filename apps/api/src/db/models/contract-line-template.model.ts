import type { ContractLineKind } from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";
import { PartialInstanceError, withoutBulkSideEffects } from "./bulk-update.js";

/**
 * Cargo programado de un contrato (D47, I5; modelo de TENANT): expensas, servicios, otro cargo o descuento. `amount` nulo = variable
 * (se carga cada mes); un descuento guarda el monto en positivo. Todas las lineas se acreditan al propietario. `fromPeriod` y
 * `toPeriod` son dias 1 de mes (`toPeriod` nulo = sin fin). `reimbursesExpenseId` no tiene FK hasta que exista `Expense` (GM5).
 * El `bigint` de Postgres llega como texto: en JS `amount` es `bigint`.
 */
export class ContractLineTemplateModel extends Model<
  InferAttributes<ContractLineTemplateModel>,
  InferCreationAttributes<ContractLineTemplateModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare contractId: string;
  declare kind: ContractLineKind;
  declare description: string;
  declare amount: CreationOptional<bigint | null>;
  declare fromPeriod: string;
  declare toPeriod: CreationOptional<string | null>;
  declare reimbursesExpenseId: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof ContractLineTemplateModel {
    const model = ContractLineTemplateModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: false },
        kind: { type: DataTypes.TEXT, allowNull: false },
        description: { type: DataTypes.TEXT, allowNull: false },
        amount: {
          type: DataTypes.BIGINT,
          allowNull: true,
          get(): bigint | null {
            const raw = this.getDataValue("amount") as unknown as string | null | undefined;
            // `undefined`: instancia parcial sin la columna cargada; leerla es un error (el `null` de la base es otra cosa).
            if (raw === undefined) throw new PartialInstanceError("amount");
            return raw === null ? null : BigInt(raw);
          },
          set(value: bigint | null): void {
            this.setDataValue("amount", (value === null ? null : value.toString()) as never);
          },
        },
        fromPeriod: { type: DataTypes.DATEONLY, allowNull: false },
        toPeriod: { type: DataTypes.DATEONLY, allowNull: true },
        reimbursesExpenseId: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "ContractLineTemplate",
        modelName: "ContractLineTemplate",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
