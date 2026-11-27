import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Garante de un contrato (D47, I4; modelo de TENANT). La persona tiene el rol `guarantor`. Se agrega y se quita mientras el
 * contrato no este `ended` ni `terminated` (trigger). Sin `updatedAt`: una fila se crea o se borra, no se edita.
 */
export class LeaseContractGuarantorModel extends Model<
  InferAttributes<LeaseContractGuarantorModel>,
  InferCreationAttributes<LeaseContractGuarantorModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare contractId: string;
  declare personId: string;
  declare createdAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof LeaseContractGuarantorModel {
    return LeaseContractGuarantorModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        contractId: { type: DataTypes.UUID, allowNull: false },
        personId: { type: DataTypes.UUID, allowNull: false },
        createdAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "LeaseContractGuarantor",
        modelName: "LeaseContractGuarantor",
        freezeTableName: true,
        updatedAt: false,
      },
    );
  }
}
