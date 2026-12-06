import * as React from "react";
import type { CSSProperties } from "react";
import { useQueryClient } from "@tanstack/react-query";
import Lightbox from "yet-another-react-lightbox";
import Captions from "yet-another-react-lightbox/plugins/captions";
import Zoom from "yet-another-react-lightbox/plugins/zoom";
import "yet-another-react-lightbox/styles.css";
import "yet-another-react-lightbox/plugins/captions.css";
import { adminWrite } from "@/lib/api";
import { adminArtworkStatusLabel } from "@/features/admin/adminUtils";
import type { AdminArtworkRow, AdminArtworkStatus } from "@/features/admin/types";
import { resolveAdminImageSrc } from "@/lib/supabaseStorage";
import { isSupabaseStorageObjectUrl, transformUrl } from "@/lib/imageTransform";
import { toast } from "@/hooks/use-toast";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { SoldBuyerPrompt, todayDateIso, type SoldBuyerValues } from "@/features/admin/components/SoldBuyerPrompt";

const STATUS_OPTIONS: AdminArtworkStatus[] = ["available", "reserved", "sold"];

function statusClass(status: AdminArtworkStatus | string): string {
  if (status === "sold") return "admin-status admin-status--filled";
  if (status === "reserved") return "admin-status admin-status--muted";
  return "admin-status";
}

function asPathList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((p): p is string => typeof p === "string" && p.trim().length > 0);
}

/** Hero + CRM extras, then public gallery_urls (deduped) — where multi-photo data often lives. */
function galleryImagePaths(row: AdminArtworkRow): string[] {
  const extras = asPathList(row.extra_image_paths);
  const gallery = asPathList(row.gallery_urls);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of [row.image_url, ...extras, ...gallery]) {
    const path = raw?.trim();
    if (!path || seen.has(path)) continue;
    seen.add(path);
    out.push(path);
  }
  return out;
}

function adminLightboxSrc(path: string): string {
  const publicUrl = resolveAdminImageSrc(path, "artworks") ?? path;
  if (isSupabaseStorageObjectUrl(publicUrl)) {
    return transformUrl(publicUrl, { width: 2400, quality: 85 });
  }
  return publicUrl;
}

function priceLabel(row: AdminArtworkRow): string {
  return row.price_usd != null ? `U$D ${row.price_usd}` : "—";
}

function GalleryCardImage({ path, title }: { path: string; title: string }) {
  const publicUrl = resolveAdminImageSrc(path, "artworks") ?? "";
  const preferred =
    publicUrl && isSupabaseStorageObjectUrl(publicUrl)
      ? transformUrl(publicUrl, { width: 480, quality: 70 })
      : publicUrl;
  const [src, setSrc] = React.useState(preferred || publicUrl);

  React.useEffect(() => {
    setSrc(preferred || publicUrl);
  }, [preferred, publicUrl]);

  if (!publicUrl) {
    return (
      <div className="admin-obras-gallery__media admin-obras-gallery__media--empty" aria-hidden>
        Sin foto
      </div>
    );
  }

  return (
    <div className="admin-obras-gallery__media">
      <img
        src={src}
        alt={title}
        loading="lazy"
        decoding="async"
        onError={() => {
          if (src !== publicUrl) setSrc(publicUrl);
        }}
      />
    </div>
  );
}

type Props = {
  rows: AdminArtworkRow[];
  isLoading: boolean;
  canEdit?: boolean;
};

type SoldTarget = { id: number; title: string; snapshot: AdminArtworkRow };

type GalleryLightbox = {
  index: number;
  slides: Array<{ src: string; alt: string; title: string; description: string }>;
};

export function ObrasGallery({ rows, isLoading, canEdit = true }: Props) {
  const qc = useQueryClient();
  const [menuId, setMenuId] = React.useState<number | null>(null);
  const [pendingId, setPendingId] = React.useState<number | null>(null);
  const [soldTarget, setSoldTarget] = React.useState<SoldTarget | null>(null);
  const [soldSubmitting, setSoldSubmitting] = React.useState(false);
  const [lightbox, setLightbox] = React.useState<GalleryLightbox | null>(null);
  const pendingTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
    };
  }, []);

  function clearPendingSoon() {
    if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
    pendingTimerRef.current = null;
  }

  function markPending(id: number) {
    clearPendingSoon();
    setPendingId(id);
    // Safety: never leave the card visually "busy" forever if the network hangs.
    pendingTimerRef.current = setTimeout(() => {
      setPendingId((cur) => (cur === id ? null : cur));
      pendingTimerRef.current = null;
    }, 12_000);
  }

  function clearPending(id: number) {
    clearPendingSoon();
    setPendingId((cur) => (cur === id ? null : cur));
  }

  function patchArtwork(id: number, patch: Partial<AdminArtworkRow>) {
    qc.setQueryData<AdminArtworkRow[]>(["admin", "artworks", "full"], (old) =>
      (old ?? []).map((r) => (r.id === id ? { ...r, ...patch } : r)),
    );
  }

  function latestRow(id: number, fallback: AdminArtworkRow): AdminArtworkRow {
    const cached = qc.getQueryData<AdminArtworkRow[]>(["admin", "artworks", "full"]);
    return cached?.find((r) => r.id === id) ?? fallback;
  }

  function openLightbox(row: AdminArtworkRow) {
    const paths = galleryImagePaths(row);
    if (paths.length === 0) return;
    const artist = row.artists?.name?.trim() || "—";
    const price = priceLabel(row);
    setLightbox({
      index: 0,
      slides: paths.map((path) => ({
        src: adminLightboxSrc(path),
        alt: row.title,
        title: row.title,
        description: `${artist} · ${price}`,
      })),
    });
  }

  async function applyStatus(
    row: AdminArtworkRow,
    next: AdminArtworkStatus,
    extra?: { comprador?: string; comprador_contacto?: string; fecha_venta?: string },
  ) {
    const current = latestRow(row.id, row);
    if (current.status === next && next !== "sold") return;
    // Re-selling (sold → sold with new buyer) is only via SoldBuyerPrompt; skip no-op sold without extras.
    if (current.status === next && next === "sold" && !extra) return;

    const prev = {
      status: current.status,
      comprador: current.comprador,
      comprador_contacto: current.comprador_contacto,
      fecha_venta: current.fecha_venta,
    };
    markPending(row.id);
    patchArtwork(row.id, {
      status: next,
      ...(extra?.comprador != null ? { comprador: extra.comprador } : {}),
      ...(extra?.comprador_contacto != null ? { comprador_contacto: extra.comprador_contacto } : {}),
      ...(extra?.fecha_venta != null ? { fecha_venta: extra.fecha_venta } : {}),
    });

    try {
      await adminWrite("artwork.update", {
        id: row.id,
        status: next,
        ...(extra ?? {}),
      });
      toast({ title: `Actualizado a ${adminArtworkStatusLabel(next)}` });
      void qc.invalidateQueries({ queryKey: ["admin", "resumen"] });
      void qc.invalidateQueries({ queryKey: ["admin", "sidebar"] });
      void qc.invalidateQueries({ queryKey: ["admin", "artworks"] });
      void qc.invalidateQueries({ queryKey: ["admin", "artwork-status-history", row.id] });
    } catch (e) {
      patchArtwork(row.id, prev);
      toast({
        title: "No se pudo actualizar, intentá de nuevo",
        description: e instanceof Error ? e.message : undefined,
        variant: "destructive",
      });
      throw e;
    } finally {
      clearPending(row.id);
    }
  }

  function requestStatus(row: AdminArtworkRow, next: AdminArtworkStatus) {
    setMenuId(null);
    const current = latestRow(row.id, row);
    if (current.status === next) return;

    if (next === "sold") {
      setSoldTarget({ id: row.id, title: current.title, snapshot: current });
      return;
    }
    void applyStatus(current, next);
  }

  async function confirmSold(values: SoldBuyerValues) {
    if (!soldTarget) return;
    const row = latestRow(soldTarget.id, soldTarget.snapshot);
    setSoldSubmitting(true);
    try {
      await applyStatus(row, "sold", {
        comprador: values.comprador,
        comprador_contacto: values.comprador_contacto,
        fecha_venta: todayDateIso(),
      });
      setSoldTarget(null);
      // Radix Dialog/Sheet can leave body pointer-events stuck after close on some mobile browsers.
      requestAnimationFrame(() => {
        if (document.body.style.pointerEvents === "none") {
          document.body.style.pointerEvents = "";
        }
      });
    } catch {
      // toast already shown; keep prompt open so they can retry or cancel
    } finally {
      setSoldSubmitting(false);
    }
  }

  if (isLoading) {
    return <p className="text-sm text-muted-foreground">Cargando…</p>;
  }

  if (rows.length === 0) {
    return <p className="text-sm text-muted-foreground">No hay obras con estos filtros.</p>;
  }

  const multiSlide = (lightbox?.slides.length ?? 0) > 1;

  return (
    <>
      <div className="admin-obras-gallery">
        {rows.map((r) => {
          const busy = pendingId === r.id;
          const hasPhotos = galleryImagePaths(r).length > 0;
          return (
            <article
              key={r.id}
              className={`admin-obras-gallery__card${busy ? " is-busy" : ""}${hasPhotos ? " is-openable" : ""}`}
            >
              <button
                type="button"
                className="admin-obras-gallery__open"
                disabled={!hasPhotos}
                onClick={() => openLightbox(r)}
                aria-label={hasPhotos ? `Ver fotos de ${r.title}` : undefined}
              >
                <GalleryCardImage path={r.image_url} title={r.title} />
                <div className="admin-obras-gallery__body">
                  <h2 className="admin-obras-gallery__title">{r.title}</h2>
                  <p className="admin-obras-gallery__artist">{r.artists?.name ?? "—"}</p>
                </div>
              </button>

              <div className="admin-obras-gallery__meta">
                <button
                  type="button"
                  className="admin-obras-gallery__price admin-obras-gallery__price-btn"
                  disabled={!hasPhotos}
                  onClick={() => openLightbox(r)}
                >
                  {priceLabel(r)}
                </button>
                <div
                  className="admin-obras-gallery__status-wrap"
                  onClick={(e) => e.stopPropagation()}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  {canEdit ? (
                    <DropdownMenu
                      open={menuId === r.id}
                      onOpenChange={(open) => setMenuId(open ? r.id : null)}
                    >
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className={`${statusClass(r.status)} admin-obras-gallery__status-btn`}
                          aria-busy={busy || undefined}
                          aria-label={`Cambiar estado de ${r.title}`}
                          onClick={(e) => e.stopPropagation()}
                        >
                          {adminArtworkStatusLabel(r.status)}
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent
                        align="end"
                        side="bottom"
                        className="admin-obras-gallery__menu w-[min(100vw-2rem,16rem)] border-bridge-black/20 p-2"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <DropdownMenuLabel className="px-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                          Estado
                        </DropdownMenuLabel>
                        {STATUS_OPTIONS.map((opt) => {
                          const active = r.status === opt;
                          return (
                            <DropdownMenuItem
                              key={opt}
                              className={`admin-obras-gallery__menu-item${active ? " is-active" : ""}`}
                              onSelect={() => {
                                requestStatus(r, opt);
                              }}
                            >
                              <span className={statusClass(opt)}>{adminArtworkStatusLabel(opt)}</span>
                            </DropdownMenuItem>
                          );
                        })}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className={`${statusClass(r.status)} admin-obras-gallery__status-btn`}>
                      {adminArtworkStatusLabel(r.status)}
                    </span>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <Lightbox
        open={lightbox != null}
        close={() => setLightbox(null)}
        index={lightbox?.index ?? 0}
        slides={lightbox?.slides ?? []}
        plugins={[Captions, Zoom]}
        captions={{ descriptionTextAlign: "start" }}
        zoom={{
          scrollToZoom: true,
          maxZoomPixelRatio: 3,
          pinchZoomV4: true,
        }}
        controller={{ closeOnBackdropClick: true }}
        carousel={{ finite: !multiSlide }}
        render={{
          buttonPrev: multiSlide ? undefined : () => null,
          buttonNext: multiSlide ? undefined : () => null,
        }}
        on={{
          view: ({ index: nextIndex }) => {
            setLightbox((cur) => (cur ? { ...cur, index: nextIndex } : cur));
          },
        }}
        styles={{
          root: { "--yarl__color_backdrop": "rgba(30, 21, 23, 0.92)" } as CSSProperties,
        }}
      />

      <SoldBuyerPrompt
        open={soldTarget != null}
        artworkTitle={soldTarget?.title ?? ""}
        submitting={soldSubmitting}
        onOpenChange={(open) => {
          if (!open && !soldSubmitting) {
            setSoldTarget(null);
            requestAnimationFrame(() => {
              if (document.body.style.pointerEvents === "none") {
                document.body.style.pointerEvents = "";
              }
            });
          }
        }}
        onConfirm={(values) => void confirmSold(values)}
      />
    </>
  );
}
