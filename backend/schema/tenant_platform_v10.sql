-- Reports: expenses log, supplier on part purchases, staff leaving date.

-- 1. Expenses (rent, salaries, utilities, tools...), one garage each.
CREATE TABLE IF NOT EXISTS expenses (
    expense_id BIGSERIAL PRIMARY KEY,
    company_id BIGINT NOT NULL DEFAULT (NULLIF(current_setting('app.company_id', true), ''))::bigint REFERENCES companies(company_id) ON DELETE CASCADE,
    location_id BIGINT DEFAULT (NULLIF(current_setting('app.location_id', true), ''))::bigint REFERENCES workshop_locations(location_id) ON DELETE CASCADE,
    expense_date DATE NOT NULL,
    category VARCHAR(40) NOT NULL,
    description VARCHAR(300),
    amount NUMERIC(14,3) NOT NULL CHECK (amount > 0),
    payment_method VARCHAR(30),
    vendor VARCHAR(150),
    created_by BIGINT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS ix_expenses_period ON expenses(company_id, location_id, expense_date);
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON expenses;
CREATE POLICY tenant_isolation ON expenses
USING (
    COALESCE(current_setting('app.platform_admin', true), 'false') = 'true'
    OR (
        company_id = NULLIF(current_setting('app.company_id', true), '')::bigint
        AND (
            COALESCE(current_setting('app.location_scope', true), 'company') <> 'location'
            OR location_id IS NULL
            OR location_id = NULLIF(current_setting('app.location_id', true), '')::bigint
        )
    )
);

-- 2. Who parts were bought from.
ALTER TABLE inventory_batches ADD COLUMN IF NOT EXISTS supplier_name VARCHAR(150);
ALTER TABLE inventory_batches ADD COLUMN IF NOT EXISTS supplier_invoice VARCHAR(60);

-- 3. When a staff member left (set and cleared automatically).
ALTER TABLE staff_data ADD COLUMN IF NOT EXISTS left_at TIMESTAMPTZ;
CREATE OR REPLACE FUNCTION staff_track_leaving() RETURNS trigger AS $$
BEGIN
    IF NEW.is_active = FALSE AND COALESCE(OLD.is_active, TRUE) = TRUE THEN
        NEW.left_at := CURRENT_TIMESTAMP;
    ELSIF NEW.is_active = TRUE THEN
        NEW.left_at := NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_staff_track_leaving ON staff_data;
CREATE TRIGGER trg_staff_track_leaving BEFORE UPDATE OF is_active ON staff_data
FOR EACH ROW EXECUTE FUNCTION staff_track_leaving();
