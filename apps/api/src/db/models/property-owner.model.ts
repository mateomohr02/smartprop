import {
  type CreationOptional,
  DataTypes,
  type InferAttributes,
  type InferCreationAttributes,
  Model,
  type Sequelize,
} from "sequelize";

/**
 * Titular de un inmueble (D47, I3; modelo de TENANT). `shareBp` en basis points (1 a 10000); la suma por inmueble es exactamente
 * 10000 (trigger diferido de la base: se valida al COMMIT, asi el conjunto se reemplaza completo en una transaccion). La persona
 * tiene el rol `owner`.
 */
export class PropertyOwnerModel extends Model<
  InferAttributes<PropertyOwnerModel>,
  InferCreationAttributes<PropertyOwnerModel>
> {
  declare id: CreationOptional<string>;
  declare tenantId: string;
  declare propertyId: string;
  declare personId: string;
  declare shareBp: number;
  declare createdAt: CreationOptional<Date>;
  declare updatedAt: CreationOptional<Date>;

  static initModel(sequelize: Sequelize): typeof PropertyOwnerModel {
    return PropertyOwnerModel.init(
      {
        id: { type: DataTypes.UUID, primaryKey: true, defaultValue: DataTypes.UUIDV4 },
        tenantId: { type: DataTypes.UUID, allowNull: false },
        propertyId: { type: DataTypes.UUID, allowNull: false },
        personId: { type: DataTypes.UUID, allowNull: false },
        shareBp: { type: DataTypes.INTEGER, allowNull: false },
        createdAt: DataTypes.DATE,
        updatedAt: DataTypes.DATE,
      },
      {
        sequelize,
        tableName: "PropertyOwner",
        modelName: "PropertyOwner",
        freezeTableName: true,
      },
    );
  }
}
