-- Link contact inquiries to the artwork that originated the Inquire CTA.
-- Nullable: generic /contact submissions and legacy ?obra=&artista= links stay null.
-- ON DELETE SET NULL: keep the message if the artwork is removed.

ALTER TABLE public.contact_messages
  ADD COLUMN IF NOT EXISTS artwork_id bigint
    REFERENCES public.artworks (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_contact_messages_artwork_id
  ON public.contact_messages (artwork_id)
  WHERE artwork_id IS NOT NULL;

COMMENT ON COLUMN public.contact_messages.artwork_id IS
  'Optional origin artwork from Inquire CTA; null for generic contact or legacy links without id.';
