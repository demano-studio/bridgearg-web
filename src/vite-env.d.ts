/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_STRIPE_PUBLISHABLE_KEY?: string;
  /** "true" to show Acquire + numeric prices on the public site; anything else hides them. */
  readonly VITE_SHOW_ACQUIRE_AND_PRICE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
