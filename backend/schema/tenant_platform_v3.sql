-- A portfolio owner (super admin) may own multiple isolated garage companies.
-- Operational records still keep their existing company_id tenant key.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS owner_user_id INT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_companies_owner_user') THEN
    ALTER TABLE companies ADD CONSTRAINT fk_companies_owner_user
      FOREIGN KEY(owner_user_id) REFERENCES users(user_id) ON DELETE RESTRICT;
  END IF;
END $$;

UPDATE companies c
SET owner_user_id = COALESCE(
  (SELECT user_id FROM company_memberships
   WHERE company_id=c.company_id AND role='owner'
   ORDER BY membership_id LIMIT 1),
  c.created_by
)
WHERE c.owner_user_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_companies_owner_user ON companies(owner_user_id, created_at DESC);
