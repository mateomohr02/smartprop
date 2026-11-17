"use client";

import {
  MAX_POST_LISTINGS,
  type ListingListItemDto,
  type PostListingRefDto,
} from "@smartprop/shared";
import { useRef, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SearchCombobox, type ComboboxSearch } from "@/components/ui/search-combobox";
import { searchListingsAction } from "../actions/post.actions";
import { LISTING_STATUS_LABELS, MESSAGES, failureText } from "../messages";

export interface ListingMentionsProps {
  mentions: readonly PostListingRefDto[];
  disabled?: boolean;
  error?: string | undefined;
  onAdd: (listing: PostListingRefDto) => void;
  /** Devuelve un mensaje si no se puede quitar (por ejemplo, tiene una tarjeta en el texto). */
  onRemove: (listingId: string) => string | null;
}

/**
 * Publicaciones que menciona la nota (hasta 10, solo de la inmobiliaria: la busqueda la resuelve la API con la
 * sesion). Las tarjetas del texto salen de esta lista.
 */
export function ListingMentions({
  mentions,
  disabled,
  error,
  onAdd,
  onRemove,
}: ListingMentionsProps) {
  const t = MESSAGES.editor;
  const [resetKey, setResetKey] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const full = mentions.length >= MAX_POST_LISTINGS;
  // Lo que devolvio la ultima busqueda: de ahi sale el estado de la publicacion elegida.
  const found = useRef(new Map<string, ListingListItemDto>());

  async function search(query: string): Promise<ComboboxSearch> {
    const result = await searchListingsAction(query);
    if (!result.ok) {
      return { ok: false, message: failureText(result.kind, result.code, result.message) };
    }
    found.current = new Map(result.data.map((listing) => [listing.id, listing]));
    return {
      ok: true,
      items: result.data
        .filter((listing) => !mentions.some((mention) => mention.id === listing.id))
        .map((listing) => ({
          id: listing.id,
          label: listing.title ?? MESSAGES.list.untitled,
          detail: LISTING_STATUS_LABELS[listing.status],
        })),
    };
  }

  return (
    <fieldset className="space-y-3 rounded-md border border-border bg-surface p-4">
      <legend className="px-1 text-base font-semibold">{t.mentionsTitle}</legend>
      <p className="text-sm text-muted-foreground">{t.mentionsHint}</p>
      {full ? (
        <p className="text-sm text-muted-foreground">{t.mentionsFull}</p>
      ) : (
        <SearchCombobox
          key={resetKey}
          id="mention-search"
          label={t.mentionsSearch}
          hint={t.mentionsSearchHint}
          disabled={disabled}
          error={error}
          value={null}
          onSelect={(item) => {
            if (!item) return;
            setNotice(null);
            onAdd({
              id: item.id,
              title: found.current.get(item.id)?.title ?? item.label,
              status: found.current.get(item.id)?.status ?? "draft",
            });
            setResetKey((n) => n + 1);
          }}
          search={search}
          noResultsText={t.mentionsEmpty}
        />
      )}
      {notice ? <Alert variant="warning">{notice}</Alert> : null}
      {mentions.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.mentionsNone}</p>
      ) : (
        <ul aria-label={t.mentionsTitle} className="space-y-2">
          {mentions.map((mention) => {
            const title = mention.title ?? MESSAGES.list.untitled;
            return (
              <li
                key={mention.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2"
              >
                <span className="min-w-0 truncate text-sm font-medium">{title}</span>
                <span className="flex items-center gap-2">
                  <Badge tone={mention.status === "published" ? "ok" : "muted"}>
                    {LISTING_STATUS_LABELS[mention.status]}
                  </Badge>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    aria-label={t.mentionRemove(title)}
                    onClick={() => setNotice(onRemove(mention.id))}
                  >
                    Quitar
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
