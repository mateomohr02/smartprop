"use client";

import type { BrandAssetKind, TenantSite } from "@smartprop/shared";
import { useState } from "react";
import { useFormContext, useWatch } from "react-hook-form";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BRAND_MESSAGES as t } from "../brand-messages";
import {
  applyBrandAsset,
  brandAccept,
  brandDeliveryUrl,
  brandFormatsText,
  uploadBrandAsset,
  validateBrandFile,
} from "../lib/brand-assets";

export interface SiteBrandAssetsProps {
  tenantId: string;
  /** Cuenta de Cloudinary para las vistas previas; `null` = se conoce recien al subir un archivo. */
  cloudName: string | null;
  /** Bloquea los controles mientras se guarda o hay un conflicto de edicion. */
  disabled?: boolean;
}

interface AssetConfig {
  kind: BrandAssetKind;
  label: string;
  help: string;
  previewLabel: string;
  previewClass: string;
}

const ASSETS: readonly AssetConfig[] = [
  {
    kind: "logoLight",
    label: t.logoLight,
    help: t.logoLightHelp,
    previewLabel: "Vista previa sobre fondo claro",
    previewClass: "bg-white",
  },
  {
    kind: "logoDark",
    label: t.logoDark,
    help: t.logoDarkHelp,
    previewLabel: "Vista previa sobre fondo oscuro",
    previewClass: "bg-neutral-900",
  },
  {
    kind: "favicon",
    label: t.favicon,
    help: t.faviconHelp,
    previewLabel: "Vista previa a 32 px",
    previewClass: "bg-white",
  },
];

/**
 * Logo claro, logo oscuro y favicon de la inmobiliaria (D46.3, B2). Sube directo a Cloudinary con una firma de la API
 * y deja el `cloudinaryId` en el borrador del formulario (`brand.logo.light|dark`, `brand.favicon`); se guarda y se
 * publica con el flujo normal del editor (L07). La API decide el permiso y el tipo/tamano en cada firma; la validacion
 * del navegador solo ahorra el viaje.
 */
export function SiteBrandAssets({ tenantId, cloudName, disabled }: SiteBrandAssetsProps) {
  const { control, setValue } = useFormContext<TenantSite>();
  const logo = useWatch({ control, name: "brand.logo" });
  const favicon = useWatch({ control, name: "brand.favicon" });
  const [knownCloud, setKnownCloud] = useState<string | null>(cloudName);

  const currentId = (kind: BrandAssetKind): string | undefined =>
    kind === "logoLight"
      ? logo?.light?.cloudinaryId
      : kind === "logoDark"
        ? logo?.dark?.cloudinaryId
        : favicon?.cloudinaryId;

  function change(kind: BrandAssetKind, cloudinaryId: string | null) {
    const next = applyBrandAsset({ logo, favicon }, kind, cloudinaryId);
    setValue("brand.logo", next.logo, { shouldDirty: true });
    setValue("brand.favicon", next.favicon, { shouldDirty: true });
  }

  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">{t.hint}</p>
      <div className="grid gap-3 lg:grid-cols-3">
        {ASSETS.map((asset) => (
          <BrandAssetField
            key={asset.kind}
            asset={asset}
            tenantId={tenantId}
            cloudinaryId={currentId(asset.kind)}
            cloudName={knownCloud}
            blocked={disabled === true}
            needsLight={asset.kind === "logoDark" && !logo?.light}
            onUploaded={(publicId, cloud) => {
              setKnownCloud(cloud);
              change(asset.kind, publicId);
            }}
            onRemove={() => change(asset.kind, null)}
          />
        ))}
      </div>
    </div>
  );
}

function BrandAssetField({
  asset,
  tenantId,
  cloudinaryId,
  cloudName,
  blocked,
  needsLight,
  onUploaded,
  onRemove,
}: {
  asset: AssetConfig;
  tenantId: string;
  cloudinaryId: string | undefined;
  cloudName: string | null;
  blocked: boolean;
  needsLight: boolean;
  onUploaded: (publicId: string, cloudName: string) => void;
  onRemove: () => void;
}) {
  const { kind } = asset;
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const inputId = `brand-${kind}`;
  const busy = progress !== null;
  const url = cloudinaryId ? brandDeliveryUrl(cloudName, cloudinaryId, kind) : null;

  async function onFile(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    setStatus(null);
    const invalid = validateBrandFile(kind, file);
    if (invalid) {
      setError(invalid);
      return;
    }
    setError(null);
    setProgress(0);
    const result = await uploadBrandAsset(tenantId, kind, file, setProgress);
    setProgress(null);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onUploaded(result.publicId, result.cloudName);
    setStatus(t.uploaded);
  }

  return (
    <fieldset className="min-w-0 space-y-2 card p-3">
      <legend className="px-1 text-sm font-semibold">{asset.label}</legend>
      <p className="text-xs text-muted-foreground">{asset.help}</p>

      <div
        className={cn(
          "flex h-24 items-center justify-center overflow-hidden rounded-md border border-border",
          asset.previewClass,
        )}
      >
        {cloudinaryId && url ? (
          // La imagen sale del CDN de Cloudinary (permitido en el CSP, `img-src`).
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={asset.previewLabel}
            className={kind === "favicon" ? "size-8 object-contain" : "max-h-20 max-w-full"}
          />
        ) : (
          <span
            className={cn(
              "px-2 text-center text-xs",
              kind === "logoDark" ? "text-neutral-300" : "text-muted-foreground",
            )}
          >
            {cloudinaryId ? t.loaded : t.none}
          </span>
        )}
      </div>

      <FormField
        id={inputId}
        label={cloudinaryId ? t.replace : "Subir archivo"}
        hint={needsLight ? t.logoDarkNeedsLight : brandFormatsText(kind)}
        error={error ?? undefined}
      >
        {(control) => (
          <Input
            {...control}
            type="file"
            accept={brandAccept(kind)}
            disabled={blocked || busy || needsLight}
            onChange={(event) => {
              void onFile(event.target.files);
              event.target.value = "";
            }}
          />
        )}
      </FormField>

      <div aria-live="polite" className="space-y-1">
        {busy ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t.uploading} {Math.round((progress ?? 0) * 100)} %
          </p>
        ) : null}
        {status ? <p className="text-xs text-muted-foreground">{status}</p> : null}
      </div>

      {cloudinaryId ? (
        <div className="space-y-1">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={blocked || busy}
            aria-label={`${t.remove} ${asset.label.toLowerCase()}`}
            onClick={() => {
              setError(null);
              setStatus(t.removed);
              onRemove();
            }}
          >
            {t.remove}
          </Button>
          {kind === "logoLight" ? (
            <p className="text-xs text-muted-foreground">{t.removeLightWarning}</p>
          ) : null}
        </div>
      ) : null}
    </fieldset>
  );
}
