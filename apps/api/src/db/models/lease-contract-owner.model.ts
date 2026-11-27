import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Propietario de un contrato AL FIRMAR (D47, I4; modelo de TENANT): copia de `PropertyOwner` al activar, para que una venta
 * posterior no cambie liquidaciones pasadas. Se edita solo con el contrato en `draft`; despues es inmutable (trigger). La suma de
 * `shareBp` es 10000 (trigger diferido).
 */
export class LeaseContractOwnerModel extends Model<
  InferAttributes<LeaseContractOwnerModel>,
  InferCreationAttributes<LeaseContractOwnerModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare contractId: string;
  declare personId: string;
  declare shareBp: number;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof LeaseContractOwnerModel {
    return LeaseContractOwnerModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: false },
        personId: { type: DataTypes.UUID, allowNull: false },
        shareBp: { type: DataTypes.INTEGER, allowNull: false },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "LeaseContractOwner",
        modelName: "LeaseContractOwner",
        freezeTableName: true,
      },
    );
  }
}
