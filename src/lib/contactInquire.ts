/** Canonical public site origin (matches SEO.tsx). */
export const SITE_URL = "https://www.bridgearg.net";

export function artworkPublicPath(artworkId: number | string): string {
  return `/artworks/${artworkId}`;
}

export function artworkPublicUrl(artworkId: number | string): string {
  return `${SITE_URL}${artworkPublicPath(artworkId)}`;
}

/** Canonical Inquire deep-link into /contact (new CTAs). */
export function buildArtworkInquirePath(opts: {
  title: string;
  artistName: string;
  artworkId: number | string;
}): string {
  const params = new URLSearchParams({
    subject: "artwork-inquiry",
    artwork: opts.title,
    artist: opts.artistName,
    artwork_id: String(opts.artworkId),
  });
  return `/contact?${params.toString()}`;
}

/** Prefill text for Message; includes public artwork URL when id is known. */
export function buildArtworkInquiryMessage(opts: {
  title: string;
  artistName: string;
  artworkId?: number | string | null;
}): string {
  const title = opts.title.trim();
  const artist = opts.artistName.trim();
  const base = `Interested in: ${title} by ${artist}`;
  if (opts.artworkId != null && String(opts.artworkId).trim() !== "") {
    return `${base} — ${artworkPublicUrl(opts.artworkId)}`;
  }
  return base;
}
