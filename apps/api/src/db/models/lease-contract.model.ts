import type {
  DepositStatus,
  FeeBase,
  LateFeeDestination,
  LeaseIndexType,
  LeaseRegime,
  LeaseStatus,
  ManagementCurrency,
  TerminationReason,
} from "@smartprop/shared";
import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type ModelAttributeColumnOptions,
  type Sequelize,
} from "sequelize";
import { PartialInstanceError, withoutBulkSideEffects } from "./bulk-update.js";

/** Columna `bigint` de dinero NOT NULL: el `bigint` de Postgres llega como texto; en JS es `bigint`. */
function moneyColumn(name: string, defaultValue?: string): ModelAttributeColumnOptions {
  return {
    type: DataTypes.BIGINT,
    allowNull: false,
    ...(defaultValue === undefined ? {} : { defaultValue }),
    // Una instancia parcial (`attributes` acotados) no trae la columna: leerla es un error, nunca un monto inventado.
    get(): bigint {
      const raw = this.getDataValue(name) as string | null | undefined;
      if (raw === null || raw === undefined) throw new PartialInstanceError(name);
      return BigInt(raw);
    },
    set(value: bigint): void {
      this.setDataValue(name, value.toString());
    },
  };
}

/**
 * Contrato de locacion (D47, I4; modelo de TENANT). `draft → active → ended | terminated`, sin vuelta atras (trigger); nace en
 * borrador y solo en borrador se borra. Montos (`baseRentAmount`, `currentRentAmount`, `depositAmount`) en la unidad minima de
 * `currency`, como `bigint`. Fechas de negocio como `YYYY-MM-DD`. Un inmueble no tiene dos contratos `active` con plazos que se
 * pisen (EXCLUDE gist, 23P01). `currentRentAmount` solo lo actualiza la aplicacion de un ajuste (INV-09).
 */
export class LeaseContractModel extends Model<
  InferAttributes<LeaseContractModel>,
  InferCreationAttributes<LeaseContractModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare number: number;
  declare propertyId: string;
  declare lesseeId: string;
  declare status: CreationOptional<LeaseStatus>;
  declare regime: LeaseRegime;
  declare startDate: string;
  declare endDate: string;
  declare currency: ManagementCurrency;
  declare baseRentAmount: bigint;
  declare currentRentAmount: bigint;
  declare currentRentFrom: CreationOptional<string | null>;
  declare indexType: LeaseIndexType;
  declare adjustEveryMonths: CreationOptional<number | null>;
  declare indexLagMonths: CreationOptional<number>;
  declare indexLagDays: CreationOptional<number>;
  declare dueDay: number;
  declare lateFeeDailyBp: number;
  declare lateFeeDestination: LateFeeDestination;
  declare adminFeeBp: number;
  declare adminFeeBase: FeeBase;
  declare firstInstallmentPeriod: CreationOptional<string | null>;
  declare adjustmentAnchor: CreationOptional<string | null>;
  declare depositAmount: CreationOptional<bigint>;
  declare depositStatus: CreationOptional<DepositStatus>;
  declare notifyLesseeOfAdjustments: CreationOptional<boolean>;
  declare terminatedOn: CreationOptional<string | null>;
  declare terminationReason: CreationOptional<TerminationReason | null>;
  declare previousContractId: CreationOptional<string | null>;
  declare activatedAt: CreationOptional<Date | null>;
  declare activatedBy: CreationOptional<string | null>;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof LeaseContractModel {
    const model = LeaseContractModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        number: { type: DataTypes.INTEGER, allowNull: false },
        propertyId: { type: DataTypes.UUID, allowNull: false },
        lesseeId: { type: DataTypes.UUID, allowNull: false },
        status: { type: DataTypes.TEXT, allowNull: false, defaultValue: "draft" },
        regime: { type: DataTypes.TEXT, allowNull: false },
        startDate: { type: DataTypes.DATEONLY, allowNull: false },
        endDate: { type: DataTypes.DATEONLY, allowNull: false },
        currency: { type: DataTypes.TEXT, allowNull: false },
        baseRentAmount: moneyColumn("baseRentAmount"),
        currentRentAmount: moneyColumn("currentRentAmount"),
        currentRentFrom: { type: DataTypes.DATEONLY, allowNull: true },
        indexType: { type: DataTypes.TEXT, allowNull: false },
        adjustEveryMonths: { type: DataTypes.SMALLINT, allowNull: true },
        indexLagMonths: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 2 },
        indexLagDays: { type: DataTypes.SMALLINT, allowNull: false, defaultValue: 0 },
        dueDay: { type: DataTypes.SMALLINT, allowNull: false },
        lateFeeDailyBp: { type: DataTypes.INTEGER, allowNull: false },
        lateFeeDestination: { type: DataTypes.TEXT, allowNull: false },
        adminFeeBp: { type: DataTypes.INTEGER, allowNull: false },
        adminFeeBase: { type: DataTypes.TEXT, allowNull: false },
        firstInstallmentPeriod: { type: DataTypes.DATEONLY, allowNull: true },
        adjustmentAnchor: { type: DataTypes.DATEONLY, allowNull: true },
        depositAmount: moneyColumn("depositAmount", "0"),
        depositStatus: { type: DataTypes.TEXT, allowNull: false, defaultValue: "none" },
        notifyLesseeOfAdjustments: {
          type: DataTypes.BOOLEAN,
          allowNull: false,
          defaultValue: true,
        },
        terminatedOn: { type: DataTypes.DATEONLY, allowNull: true },
        terminationReason: { type: DataTypes.TEXT, allowNull: true },
        previousContractId: { type: DataTypes.UUID, allowNull: true },
        activatedAt: { type: DataTypes.DATE, allowNull: true },
        activatedBy: { type: DataTypes.UUID, allowNull: true },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "LeaseContract",
        modelName: "LeaseContract",
        freezeTableName: true,
      },
    );
    return withoutBulkSideEffects(model);
  }
}
