/**
 * `Model.update` estatico de Sequelize arma una instancia PARCIAL con los valores del `SET` y, con `sideEffects` (por defecto), lee
 * TODOS sus getters para recoger efectos de setters virtuales. Los modelos de gestion con una columna `bigint` y un getter propio
 * (que lanza si la columna no esta cargada, para que una lectura parcial nunca devuelva un monto inventado) no tienen setters
 * virtuales: este mecanismo explicito apaga `sideEffects` en su `update` estatico y deja el getter estricto en todo lo demas.
 * Se llama una vez, en `initModel` de cada modelo con un getter de ese tipo.
 */
export function withoutBulkSideEffects<M extends { update: unknown }>(model: M): M {
  const original = model.update as unknown as (values: object, options: object) => Promise<unknown>;
  Object.defineProperty(model, "update", {
    configurable: true,
    writable: true,
    value: function update(values: object, options: object): Promise<unknown> {
      return original.call(model, values, { ...options, sideEffects: false });
    },
  });
  return model;
}

/** Error de un getter `bigint` leido sobre una instancia sin la columna cargada (`attributes` acotados, `build` parcial). */
export class PartialInstanceError extends Error {
  constructor(column: string) {
    super(`La columna ${column} no esta cargada en esta instancia`);
    this.name = "PartialInstanceError";
  }
}
