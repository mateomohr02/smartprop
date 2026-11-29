import {
  CoverageDtoSchema,
  ManagementOverviewDtoSchema,
  ManagementSettingsDtoSchema,
  ManagementStatsDtoSchema,
} from "@smartprop/shared";
import { describe, expect, it } from "vitest";
import { coverageDto, emptyOverviewDto, overviewDto, settingsDto, statsDto } from "./fixtures";

/** Las fabricas de G1, G15 y B4 cumplen los schemas compartidos: las pruebas de pantalla parten de datos que la API podria enviar. */
describe("fabricas de G1, G15 y B4", () => {
  it("cumplen los schemas de packages/shared", () => {
    expect(ManagementOverviewDtoSchema.safeParse(overviewDto()).success).toBe(true);
    expect(ManagementOverviewDtoSchema.safeParse(emptyOverviewDto()).success).toBe(true);
    expect(CoverageDtoSchema.safeParse(coverageDto()).success).toBe(true);
    expect(CoverageDtoSchema.safeParse(coverageDto(5_000_000)).success).toBe(true);
    expect(ManagementSettingsDtoSchema.safeParse(settingsDto()).success).toBe(true);
    expect(ManagementStatsDtoSchema.safeParse(statsDto()).success).toBe(true);
    expect(ManagementStatsDtoSchema.safeParse(statsDto({ stats: null })).success).toBe(true);
  });
});
