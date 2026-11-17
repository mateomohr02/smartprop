"use client";

import {
  PROPERTY_CONDITIONS,
  type AmenityDto,
  type LocationRef,
  type PropertyTypeDto,
  type RoomTypeDto,
} from "@smartprop/shared";
import { useEffect } from "react";
import { useFieldArray, useFormContext } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Checkbox, Select } from "@/components/ui/select";
import { messagesFor, type PublishIssue } from "../lib/publish-errors";
import { CONDITION_LABELS } from "../messages";
import type { PropertyFormValues } from "../schemas/property-form.schema";
import { LocationFields } from "./location-fields";

export interface StepPropertyProps {
  propertyTypes: readonly PropertyTypeDto[];
  amenities: readonly AmenityDto[];
  roomTypes: readonly RoomTypeDto[];
  /** Localidad y barrio ya guardados (con su nombre) para mostrarlos al abrir. */
  initialLocation: { locality: LocationRef | null; neighborhood: LocationRef | null };
  publishIssues: readonly PublishIssue[];
}

/** Paso 1 · Inmueble. Vive dentro del `FormProvider` del editor (React Hook Form + schemas compartidos). */
export function StepProperty({
  propertyTypes,
  amenities,
  roomTypes,
  initialLocation,
  publishIssues,
}: StepPropertyProps) {
  const {
    register,
    setValue,
    watch,
    control,
    formState: { errors },
  } = useFormContext<PropertyFormValues>();
  // La localidad y el barrio los carga el buscador (`setValue`): se registran para que viajen con el formulario.
  useEffect(() => {
    register("localityId");
    register("neighborhoodId");
  }, [register]);
  const rooms = useFieldArray({ control, name: "roomDetails" });
  const issue = (field: string) => messagesFor(publishIssues, 1, field);
  const usedRoomTypes = watch("roomDetails").map((room) => room.roomTypeId);
  const nextRoomType = roomTypes.find((type) => !usedRoomTypes.includes(type.id));

  const numberField = (
    name: "coveredM2" | "totalM2" | "rooms" | "bedrooms" | "bathrooms" | "ageYears",
    label: string,
  ) => (
    <FormField id={`p-${name}`} label={label} error={errors[name]?.message}>
      {(control) => <Input {...control} inputMode="numeric" {...register(name)} />}
    </FormField>
  );

  return (
    <div className="space-y-6">
      <fieldset className="space-y-4 rounded-md border border-border bg-surface p-4">
        <legend className="px-1 text-base font-semibold">Tipo y ubicación</legend>

        <FormField
          id="p-type"
          label="Tipo de inmueble"
          hint="Catálogo global de tipos."
          error={errors.propertyTypeId?.message ?? issue("propertyTypeId")}
        >
          {(control) => (
            <Select {...control} {...register("propertyTypeId")}>
              <option value="">Elegí un tipo</option>
              {propertyTypes.map((type) => (
                <option key={type.id} value={type.id}>
                  {type.name}
                </option>
              ))}
            </Select>
          )}
        </FormField>

        <LocationFields
          initial={initialLocation}
          localityError={errors.localityId?.message ?? issue("localityId")}
          neighborhoodError={errors.neighborhoodId?.message}
          onChange={({ localityId, neighborhoodId }) => {
            setValue("localityId", localityId, { shouldDirty: true, shouldValidate: true });
            setValue("neighborhoodId", neighborhoodId, { shouldDirty: true });
          }}
        />

        <FormField
          id="p-address"
          label="Dirección"
          error={errors.address?.message ?? issue("address")}
        >
          {(control) => <Input {...control} autoComplete="off" {...register("address")} />}
        </FormField>

        <Checkbox
          label="Mostrar la dirección y el punto exacto en el sitio"
          {...register("showExactLocation")}
        />
        <p className="-mt-2 text-xs text-muted-foreground">
          Si lo dejás sin marcar, el sitio muestra una zona aproximada (un círculo de unos 300 m) y
          oculta la dirección.
        </p>

        <details className="rounded-md border border-border bg-surface p-3">
          <summary className="cursor-pointer text-sm font-medium">
            Coordenadas del punto (opcional)
          </summary>
          <p className="mt-2 text-xs text-muted-foreground">
            Latitud y longitud dentro de Argentina, por ejemplo -32,03 y -60,31. El mapa para
            arrastrar el pin llega con el sitio.
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <FormField id="p-lat" label="Latitud" error={errors.geo?.lat?.message}>
              {(control) => <Input {...control} inputMode="decimal" {...register("geo.lat")} />}
            </FormField>
            <FormField id="p-lng" label="Longitud" error={errors.geo?.lng?.message}>
              {(control) => <Input {...control} inputMode="decimal" {...register("geo.lng")} />}
            </FormField>
          </div>
        </details>
      </fieldset>

      <fieldset className="space-y-4 rounded-md border border-border bg-surface p-4">
        <legend className="px-1 text-base font-semibold">Características</legend>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {numberField("coveredM2", "m² cubiertos")}
          {numberField("totalM2", "m² totales")}
          {numberField("rooms", "Ambientes")}
          {numberField("bedrooms", "Dormitorios")}
          {numberField("bathrooms", "Baños")}
          {numberField("ageYears", "Antigüedad (años)")}
        </div>
        <FormField id="p-condition" label="Estado" error={errors.condition?.message}>
          {(control) => (
            <Select {...control} {...register("condition")}>
              <option value="">Sin indicar</option>
              {PROPERTY_CONDITIONS.map((condition) => (
                <option key={condition} value={condition}>
                  {CONDITION_LABELS[condition]}
                </option>
              ))}
            </Select>
          )}
        </FormField>
      </fieldset>

      <fieldset className="space-y-3 rounded-md border border-border bg-surface p-4">
        <legend className="px-1 text-base font-semibold">Ambientes por tipo</legend>
        {rooms.fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Opcional. Por ejemplo: 2 dormitorios, 1 cochera.
          </p>
        ) : null}
        <ul className="space-y-3">
          {rooms.fields.map((field, index) => (
            <li key={field.id} className="grid gap-3 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
              <FormField
                id={`p-room-${index}-type`}
                label="Tipo de ambiente"
                error={errors.roomDetails?.[index]?.roomTypeId?.message}
              >
                {(control) => (
                  <Select {...control} {...register(`roomDetails.${index}.roomTypeId` as const)}>
                    {roomTypes.map((type) => (
                      <option
                        key={type.id}
                        value={type.id}
                        disabled={
                          usedRoomTypes.includes(type.id) && usedRoomTypes[index] !== type.id
                        }
                      >
                        {type.name}
                      </option>
                    ))}
                  </Select>
                )}
              </FormField>
              <FormField
                id={`p-room-${index}-qty`}
                label="Cantidad"
                error={errors.roomDetails?.[index]?.quantity?.message}
              >
                {(control) => (
                  <Input
                    {...control}
                    inputMode="numeric"
                    {...register(`roomDetails.${index}.quantity` as const)}
                  />
                )}
              </FormField>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => rooms.remove(index)}
                aria-label={`Quitar ambiente ${index + 1}`}
              >
                Quitar
              </Button>
            </li>
          ))}
        </ul>
        {errors.roomDetails?.message ? (
          <p className="text-xs text-err">{errors.roomDetails.message}</p>
        ) : null}
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={nextRoomType === undefined}
          onClick={() =>
            nextRoomType && rooms.append({ roomTypeId: nextRoomType.id, quantity: "1" })
          }
        >
          Agregar ambiente
        </Button>
      </fieldset>

      <fieldset className="rounded-md border border-border bg-surface p-4">
        <legend className="px-1 text-base font-semibold">Comodidades</legend>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {amenities.map((amenity) => (
            <Checkbox
              key={amenity.id}
              label={amenity.name}
              value={amenity.id}
              {...register("amenityIds")}
            />
          ))}
        </div>
        {errors.amenityIds?.message ? (
          <p className="mt-2 text-xs text-err">{errors.amenityIds.message}</p>
        ) : null}
      </fieldset>
    </div>
  );
}
