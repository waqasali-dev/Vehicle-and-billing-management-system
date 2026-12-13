-- Accounts by phone number: a login is identified by its phone (stored in
-- international E.164 form, e.g. +923123456789) and/or an email. Email is
-- no longer required for staff or customer logins.
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(20);
ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE staff_data ALTER COLUMN email DROP NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_users_phone_e164') THEN
    ALTER TABLE users ADD CONSTRAINT chk_users_phone_e164 CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{6,14}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='chk_users_has_login') THEN
    ALTER TABLE users ADD CONSTRAINT chk_users_has_login CHECK (phone IS NOT NULL OR email IS NOT NULL);
  END IF;
END $$;

-- One login per phone number across the whole platform; the same person can
-- belong to many garages through company_memberships.
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone ON users(phone) WHERE phone IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_lower ON users(LOWER(email)) WHERE email IS NOT NULL;
