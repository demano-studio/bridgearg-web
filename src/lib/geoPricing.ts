const PRICE_HIDDEN_COUNTRIES = ["AR"]; // agregar acá para sumar países ocultos

/**
 * Master switch for public Acquire CTA + numeric prices.
 * Vite exposes only VITE_* to the client — set VITE_SHOW_ACQUIRE_AND_PRICE=true to re-enable.
 * Unset / any value other than "true" keeps commerce UI off (Price on request, no Acquire).
 */
export const SHOW_ACQUIRE_AND_PRICE =
  import.meta.env.VITE_SHOW_ACQUIRE_AND_PRICE === "true";

export function shouldShowAcquire(): boolean {
  return SHOW_ACQUIRE_AND_PRICE;
}

export function shouldShowPrice(): boolean {
  if (!SHOW_ACQUIRE_AND_PRICE) return false;
  if (typeof document === "undefined") return true; // SSR/build: default visible when flag on
  const match = document.cookie.match(/visitor_country=([^;]+)/);
  const country = match?.[1];
  // Si no se pudo detectar el país, default a VISIBLE (más permisivo)
  return !country || !PRICE_HIDDEN_COUNTRIES.includes(country);
}
