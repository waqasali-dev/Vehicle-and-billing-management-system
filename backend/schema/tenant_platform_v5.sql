-- Company portals: each garage company gets a permanent subdomain slug
-- (kashi -> kashi.gms.com, or kashi.localhost:3000 in development).
ALTER TABLE companies ADD COLUMN IF NOT EXISTS portal_slug VARCHAR(40);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS portal_slug_set_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_companies_portal_slug_format') THEN
    ALTER TABLE companies ADD CONSTRAINT chk_companies_portal_slug_format
      CHECK (portal_slug IS NULL OR portal_slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$');
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS uq_companies_portal_slug ON companies(portal_slug) WHERE portal_slug IS NOT NULL;

-- Once chosen, a portal slug never changes (links, bookmarks and customer
-- logins depend on it). Enforced here so no code path can bypass it.
CREATE OR REPLACE FUNCTION lock_company_portal_slug() RETURNS trigger AS $$
BEGIN
  IF OLD.portal_slug IS NOT NULL AND NEW.portal_slug IS DISTINCT FROM OLD.portal_slug THEN
    RAISE EXCEPTION 'The portal address of a company cannot be changed once set.' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.portal_slug IS NULL AND NEW.portal_slug IS NOT NULL THEN
    NEW.portal_slug_set_at := CURRENT_TIMESTAMP;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_lock_company_portal_slug ON companies;
CREATE TRIGGER trg_lock_company_portal_slug BEFORE UPDATE OF portal_slug ON companies
  FOR EACH ROW EXECUTE FUNCTION lock_company_portal_slug();
