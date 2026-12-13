-- Additive multi-company foundation. Existing primary keys and business IDs stay intact.
CREATE TABLE IF NOT EXISTS companies (
    company_id BIGSERIAL PRIMARY KEY,
    legal_name VARCHAR(180),
    display_name VARCHAR(180) NOT NULL,
    slug VARCHAR(180) NOT NULL UNIQUE,
    country_code CHAR(2),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('trial','active','suspended','closed')),
    plan_code VARCHAR(40) NOT NULL DEFAULT 'starter',
    trial_ends_at TIMESTAMPTZ,
    logo_path TEXT,
    brand_color VARCHAR(20),
    support_email VARCHAR(180),
    support_phone VARCHAR(40),
    website VARCHAR(255),
    tax_identifier VARCHAR(100),
    terms_accepted_at TIMESTAMPTZ,
    created_by INT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS workshop_locations (
    location_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL REFERENCES companies(company_id) ON DELETE CASCADE,
    location_name VARCHAR(180) NOT NULL,
    slug VARCHAR(180) NOT NULL,
    address TEXT,
    phone VARCHAR(40),
    timezone VARCHAR(80) NOT NULL DEFAULT 'UTC',
    booking_email VARCHAR(180),
    status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id, slug),
    UNIQUE(company_id, location_id)
);

CREATE TABLE IF NOT EXISTS company_memberships (
    membership_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL REFERENCES companies(company_id) ON DELETE CASCADE,
    location_id BIGINT,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    role VARCHAR(30) NOT NULL CHECK (role IN ('owner','company_admin','manager','staff','car_owner')),
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id, user_id),
    FOREIGN KEY(company_id, location_id) REFERENCES workshop_locations(company_id, location_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_default_per_user ON company_memberships(user_id) WHERE is_default;
CREATE INDEX IF NOT EXISTS idx_memberships_user_active ON company_memberships(user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_memberships_company_role ON company_memberships(company_id, role);

CREATE TABLE IF NOT EXISTS platform_admins (
    user_id INT PRIMARY KEY REFERENCES users(user_id) ON DELETE CASCADE,
    granted_by INT REFERENCES users(user_id),
    granted_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    is_active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS platform_state (
    singleton_id SMALLINT PRIMARY KEY DEFAULT 1 CHECK(singleton_id = 1),
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    maintenance_message TEXT NOT NULL DEFAULT 'The service is temporarily paused. Please try again soon.',
    changed_by INT REFERENCES users(user_id),
    changed_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    planned_resume_at TIMESTAMPTZ
);
INSERT INTO platform_state(singleton_id) VALUES (1) ON CONFLICT(singleton_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS platform_audit_logs (
    log_id BIGSERIAL PRIMARY KEY,
    actor_user_id INT REFERENCES users(user_id),
    action VARCHAR(60) NOT NULL,
    company_id BIGINT REFERENCES companies(company_id),
    reason TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS company_email_verifications (
    verification_id BIGSERIAL PRIMARY KEY,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ;
UPDATE users SET email_verified_at = COALESCE(email_verified_at, created_at, CURRENT_TIMESTAMP);
ALTER TABLE users ALTER COLUMN email_verified_at SET DEFAULT CURRENT_TIMESTAMP;

CREATE TABLE IF NOT EXISTS referral_programs (
    program_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL REFERENCES companies(company_id) ON DELETE CASCADE,
    name VARCHAR(120) NOT NULL DEFAULT 'Garage referral program',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    qualification_rule VARCHAR(40) NOT NULL DEFAULT 'admin_confirmation' CHECK (qualification_rule IN ('admin_confirmation','first_paid_invoice')),
    reward_type VARCHAR(40) NOT NULL DEFAULT 'fixed_service_credit' CHECK (reward_type IN ('next_service_free','percentage_off','fixed_service_credit','free_labor','parts_credit','plan_credit','extra_access')),
    reward_value NUMERIC(10,2) NOT NULL DEFAULT 25 CHECK (reward_value >= 0),
    reward_currency CHAR(3) NOT NULL DEFAULT 'USD',
    reward_description TEXT NOT NULL DEFAULT 'Credit toward the next qualifying service',
    minimum_invoice NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (minimum_invoice >= 0),
    maximum_reward NUMERIC(10,2),
    expires_after_days INT NOT NULL DEFAULT 180 CHECK (expires_after_days BETWEEN 1 AND 3650),
    reward_referrer BOOLEAN NOT NULL DEFAULT TRUE,
    reward_referred BOOLEAN NOT NULL DEFAULT FALSE,
    updated_by INT REFERENCES users(user_id),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id)
);

CREATE TABLE IF NOT EXISTS referral_codes (
    referral_code_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL REFERENCES companies(company_id) ON DELETE CASCADE,
    user_id INT NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    code VARCHAR(24) NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id, code),
    UNIQUE(company_id, user_id)
);

CREATE TABLE IF NOT EXISTS referrals (
    referral_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL REFERENCES companies(company_id) ON DELETE CASCADE,
    referrer_user_id INT NOT NULL REFERENCES users(user_id),
    referred_user_id INT NOT NULL REFERENCES users(user_id),
    referral_code_id BIGINT REFERENCES referral_codes(referral_code_id),
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','qualified','rewarded','rejected')),
    attribution_source VARCHAR(20) NOT NULL DEFAULT 'admin' CHECK (attribution_source IN ('code','admin')),
    confirmed_by INT REFERENCES users(user_id),
    confirmed_at TIMESTAMPTZ,
    qualification_rule_snapshot VARCHAR(40) NOT NULL DEFAULT 'admin_confirmation',
    reward_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
    rejection_reason TEXT,
    note TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(company_id, referred_user_id),
    CHECK(referrer_user_id <> referred_user_id)
);
CREATE INDEX IF NOT EXISTS idx_referrals_company_status ON referrals(company_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS referral_reward_ledger (
    reward_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL REFERENCES companies(company_id) ON DELETE CASCADE,
    referral_id BIGINT NOT NULL REFERENCES referrals(referral_id) ON DELETE RESTRICT,
    recipient_user_id INT NOT NULL REFERENCES users(user_id),
    reward_type VARCHAR(40) NOT NULL,
    reward_snapshot JSONB NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'available' CHECK (status IN ('available','redeemed','expired','revoked')),
    expires_at TIMESTAMPTZ,
    redeemed_invoice_id VARCHAR(30),
    approved_by INT REFERENCES users(user_id),
    redeemed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(referral_id, recipient_user_id)
);
CREATE INDEX IF NOT EXISTS idx_referral_rewards_available ON referral_reward_ledger(company_id, recipient_user_id, status);

ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS referral_credit_amount NUMERIC(10,2) NOT NULL DEFAULT 0;
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS referral_reward_id BIGINT REFERENCES referral_reward_ledger(reward_id);
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS currency_code_snapshot VARCHAR(10);
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS currency_symbol_snapshot VARCHAR(10);
ALTER TABLE invoice_data ADD COLUMN IF NOT EXISTS currency_decimals_snapshot INT;
UPDATE invoice_data i SET currency_code_snapshot=s.currency_code,
    currency_symbol_snapshot=s.currency_symbol, currency_decimals_snapshot=s.currency_decimals
FROM workshop_settings s WHERE i.currency_code_snapshot IS NULL AND s.id=1;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='invoice_data' AND column_name='total_amount' AND is_generated='ALWAYS' AND generation_expression NOT LIKE '%referral_credit_amount%') THEN
    ALTER TABLE invoice_data DROP COLUMN total_amount;
    ALTER TABLE invoice_data ADD COLUMN total_amount NUMERIC(10,2)
      GENERATED ALWAYS AS (GREATEST(0, subtotal + tax_amount - referral_credit_amount)) STORED;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION qualify_customer_referral_after_payment()
RETURNS TRIGGER AS $$
DECLARE referred_user INT;
DECLARE referral_row RECORD;
DECLARE reward_recipient INT;
DECLARE recipient_flag TEXT;
BEGIN
  IF NEW.status::text <> 'paid' OR (TG_OP = 'UPDATE' AND OLD.status::text = 'paid') THEN RETURN NEW; END IF;
  SELECT user_id INTO referred_user FROM users WHERE owner_id=NEW.owner_id AND is_active=TRUE LIMIT 1;
  IF referred_user IS NULL THEN RETURN NEW; END IF;
  FOR referral_row IN
    UPDATE referrals SET status='rewarded'
    WHERE company_id=NEW.company_id AND referred_user_id=referred_user
      AND status='pending' AND qualification_rule_snapshot='first_paid_invoice'
    RETURNING *
  LOOP
    FOREACH recipient_flag IN ARRAY ARRAY['reward_referrer','reward_referred'] LOOP
      IF COALESCE((referral_row.reward_snapshot->>recipient_flag)::boolean,FALSE) THEN
        reward_recipient := CASE WHEN recipient_flag='reward_referrer' THEN referral_row.referrer_user_id ELSE referral_row.referred_user_id END;
        INSERT INTO referral_reward_ledger(company_id,referral_id,recipient_user_id,reward_type,reward_snapshot,expires_at,approved_by)
        VALUES(NEW.company_id,referral_row.referral_id,reward_recipient,
          COALESCE(referral_row.reward_snapshot->>'reward_type','fixed_service_credit'),
          referral_row.reward_snapshot,
          CURRENT_TIMESTAMP + make_interval(days => COALESCE((referral_row.reward_snapshot->>'expires_after_days')::int,180)),
          referral_row.confirmed_by)
        ON CONFLICT(referral_id,recipient_user_id) DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_qualify_customer_referral_after_payment ON invoice_data;
CREATE TRIGGER trg_qualify_customer_referral_after_payment
AFTER INSERT OR UPDATE OF status ON invoice_data
FOR EACH ROW EXECUTE FUNCTION qualify_customer_referral_after_payment();

-- The existing workshop becomes company/location 1. The old public IDs remain unchanged.
INSERT INTO companies(company_id, display_name, slug, status)
VALUES (1, 'Precision Garage', 'precision-garage', 'active')
ON CONFLICT(company_id) DO NOTHING;
INSERT INTO workshop_locations(location_id, company_id, location_name, slug, timezone)
VALUES (1, 1, 'Main Workshop', 'main-workshop', 'UTC')
ON CONFLICT(location_id) DO NOTHING;
SELECT setval(pg_get_serial_sequence('companies','company_id'), GREATEST((SELECT COALESCE(MAX(company_id),1) FROM companies),1), true);
SELECT setval(pg_get_serial_sequence('workshop_locations','location_id'), GREATEST((SELECT COALESCE(MAX(location_id),1) FROM workshop_locations),1), true);

ALTER TABLE workshop_settings DROP CONSTRAINT IF EXISTS chk_single_settings;
CREATE SEQUENCE IF NOT EXISTS workshop_settings_id_seq;
ALTER TABLE workshop_settings ALTER COLUMN id SET DEFAULT nextval('workshop_settings_id_seq');
ALTER SEQUENCE workshop_settings_id_seq OWNED BY workshop_settings.id;
SELECT setval('workshop_settings_id_seq', GREATEST((SELECT COALESCE(MAX(id),1) FROM workshop_settings),1), true);
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS company_id BIGINT;
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS location_id BIGINT;
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS payment_instructions TEXT;
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS invoice_prefix VARCHAR(20);
UPDATE workshop_settings SET company_id=1, location_id=1 WHERE company_id IS NULL OR location_id IS NULL;
ALTER TABLE workshop_settings ALTER COLUMN company_id SET DEFAULT NULLIF(current_setting('app.company_id', true),'')::bigint;
ALTER TABLE workshop_settings ALTER COLUMN location_id SET DEFAULT NULLIF(current_setting('app.location_id', true),'')::bigint;
CREATE UNIQUE INDEX IF NOT EXISTS uq_workshop_settings_company_location ON workshop_settings(company_id, location_id);

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'car_owners','vehicles','staff_data','inventory_data','inventory_batches','inventory_price_history',
    'work_order_data','work_order_items','work_order_media','work_order_item_allocations','invoice_data',
    'audit_logs','scheduled_tasks','workshop_bays','appointments','workshop_settings','invoice_data',
    'referral_programs','referral_codes','referrals','referral_reward_ledger'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS company_id BIGINT', t);
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS location_id BIGINT', t);
    EXECUTE format('UPDATE %I SET company_id=1, location_id=1 WHERE company_id IS NULL OR location_id IS NULL', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN company_id SET DEFAULT NULLIF(current_setting(''app.company_id'', true),'''')::bigint', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN location_id SET DEFAULT NULLIF(current_setting(''app.location_id'', true),'''')::bigint', t);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN company_id SET NOT NULL', t);
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'fk_'||t||'_company') THEN
      EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (company_id) REFERENCES companies(company_id)', t, 'fk_'||t||'_company');
    END IF;
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I(company_id, location_id)', 'idx_'||t||'_tenant_location', t);
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (company_id = NULLIF(current_setting(''app.company_id'', true),'''')::bigint OR COALESCE(current_setting(''app.platform_admin'', true),''false'') = ''true'') WITH CHECK (company_id = NULLIF(current_setting(''app.company_id'', true),'''')::bigint OR COALESCE(current_setting(''app.platform_admin'', true),''false'') = ''true'')', t);
  END LOOP;
END $$;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_bay_id_fkey;
ALTER TABLE workshop_bays DROP CONSTRAINT IF EXISTS workshop_bays_pkey;
ALTER TABLE workshop_bays ADD CONSTRAINT workshop_bays_pkey PRIMARY KEY(company_id,bay_id);
ALTER TABLE appointments ADD CONSTRAINT fk_appointments_bay_company
    FOREIGN KEY(company_id,bay_id) REFERENCES workshop_bays(company_id,bay_id) ON DELETE RESTRICT;

ALTER TABLE vehicles DROP CONSTRAINT IF EXISTS vehicles_vin_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_vehicles_company_vin ON vehicles(company_id,vin);
ALTER TABLE staff_data DROP CONSTRAINT IF EXISTS staff_data_email_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_company_email ON staff_data(company_id,LOWER(email));
ALTER TABLE inventory_data DROP CONSTRAINT IF EXISTS inventory_data_sku_key;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_company_sku ON inventory_data(company_id,sku);

-- Seed the first garage memberships. Existing logins keep their IDs and passwords.
INSERT INTO company_memberships(company_id, location_id, user_id, role, is_default)
SELECT 1, 1, u.user_id,
       CASE WHEN u.role='admin' AND u.user_id=(SELECT MIN(user_id) FROM users WHERE role='admin') THEN 'owner'
            WHEN u.role='admin' THEN 'company_admin'
            WHEN u.role='staff' THEN 'staff' ELSE 'car_owner' END,
       row_number() OVER (PARTITION BY u.user_id ORDER BY u.user_id)=1
FROM users u
ON CONFLICT(company_id,user_id) DO NOTHING;
INSERT INTO referral_programs(company_id) VALUES(1) ON CONFLICT(company_id) DO NOTHING;

CREATE OR REPLACE FUNCTION enforce_same_company_relationships()
RETURNS TRIGGER AS $$
BEGIN
  -- Branch on the table first. PL/pgSQL does not short-circuit AND/OR, so a
  -- NEW.<column> reference must only appear inside the branch of a table that
  -- actually has that column.
  IF TG_TABLE_NAME='vehicles' THEN
    IF NOT EXISTS (SELECT 1 FROM car_owners WHERE owner_id=NEW.owner_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'vehicle owner must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='inventory_batches' THEN
    IF NOT EXISTS (SELECT 1 FROM inventory_data WHERE part_id=NEW.part_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'inventory batch part must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='inventory_price_history' THEN
    IF NOT EXISTS (SELECT 1 FROM inventory_data WHERE part_id=NEW.part_id AND company_id=NEW.company_id)
       OR (NEW.batch_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inventory_batches WHERE batch_id=NEW.batch_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'inventory history references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_data' THEN
    IF NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_id=NEW.vehicle_id AND company_id=NEW.company_id)
       OR (NEW.assigned_staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_data WHERE staff_id=NEW.assigned_staff_id AND company_id=NEW.company_id))
       OR (NEW.service_advisor_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_data WHERE staff_id=NEW.service_advisor_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'work order vehicle and staff must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_items' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id)
       OR (NEW.part_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM inventory_data WHERE part_id=NEW.part_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'work order item references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_media' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'work order media must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='work_order_item_allocations' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_items WHERE item_id=NEW.item_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM inventory_batches WHERE batch_id=NEW.batch_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'inventory allocations must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='invoice_data' THEN
    IF NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM car_owners WHERE owner_id=NEW.owner_id AND company_id=NEW.company_id) THEN
      RAISE EXCEPTION 'invoice references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='appointments' THEN
    IF NOT EXISTS (SELECT 1 FROM car_owners WHERE owner_id=NEW.owner_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_id=NEW.vehicle_id AND company_id=NEW.company_id)
       OR NOT EXISTS (SELECT 1 FROM workshop_bays WHERE bay_id=NEW.bay_id AND company_id=NEW.company_id)
       OR (NEW.work_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'appointment references must belong to the same garage company';
    END IF;
  ELSIF TG_TABLE_NAME='scheduled_tasks' THEN
    IF (NEW.work_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM work_order_data WHERE work_order_id=NEW.work_order_id AND company_id=NEW.company_id))
       OR (NEW.vehicle_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM vehicles WHERE vehicle_id=NEW.vehicle_id AND company_id=NEW.company_id))
       OR (NEW.assigned_staff_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM staff_data WHERE staff_id=NEW.assigned_staff_id AND company_id=NEW.company_id)) THEN
      RAISE EXCEPTION 'scheduled task references must belong to the same garage company';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DO $$
DECLARE t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['vehicles','inventory_batches','inventory_price_history','work_order_data','work_order_items','work_order_media','work_order_item_allocations','invoice_data','appointments','scheduled_tasks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_same_company_refs ON %I',t);
    EXECUTE format('CREATE TRIGGER trg_same_company_refs BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION enforce_same_company_relationships()',t);
  END LOOP;
END $$;

