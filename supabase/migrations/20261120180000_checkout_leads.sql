-- Checkout email leads (pre-Continue soft capture) + admin "leads" section.

-- 0) Allow status 'lead' on purchase_verifications
ALTER TABLE public.purchase_verifications
  DROP CONSTRAINT IF EXISTS purchase_verifications_status_check;

ALTER TABLE public.purchase_verifications
  ADD CONSTRAINT purchase_verifications_status_check
  CHECK (status = ANY (ARRAY[
    'pending'::text,
    'approved'::text,
    'declined'::text,
    'in_review'::text,
    'abandoned'::text,
    'lead'::text
  ]));

-- 1) Allow section 'leads' on admin_permissions
ALTER TABLE public.admin_permissions
  DROP CONSTRAINT IF EXISTS admin_permissions_section_check;

ALTER TABLE public.admin_permissions
  ADD CONSTRAINT admin_permissions_section_check
  CHECK (section IN (
    'resumen', 'obras', 'artistas', 'lotes', 'pedidos',
    'mensajes', 'suscriptores', 'leads', 'trade', 'papelera', 'equipo'
  ));

-- 2) Lookup helper for soft-upsert / didit-session reuse
CREATE INDEX IF NOT EXISTS idx_pv_unconsumed_email_artwork
  ON public.purchase_verifications (lower(buyer_email), artwork_id)
  WHERE consumed_at IS NULL AND buyer_email IS NOT NULL;

-- 3) Admin read access for Leads page (service_role keeps full access via existing policy)
GRANT SELECT ON public.purchase_verifications TO authenticated;

CREATE POLICY "Admins can view purchase_verifications for leads"
  ON public.purchase_verifications
  FOR SELECT
  TO authenticated
  USING (
    public.is_admin_owner()
    OR public.admin_can('leads', 'view')
  );
