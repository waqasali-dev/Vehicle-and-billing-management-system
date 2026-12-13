-- One company, many garages.
-- A company (companies row) owns the portal address, logo and customers.
-- Each garage is a workshop_locations row with its own admin, staff, work
-- orders, invoices, stock, bays and settings. Garage admins and staff only see
-- their own garage; the company owner and the company's customers see all of
-- the company's garages.

-- 1. Garage-level row security. app.location_scope = 'location' is set for
--    members tied to one garage; anything else keeps company-wide access.
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'appointments','audit_logs','inventory_batches','inventory_data','inventory_price_history',
        'invoice_data','scheduled_tasks','staff_data','work_order_data','work_order_item_allocations',
        'work_order_items','work_order_media','workshop_bays','workshop_settings'
    ] LOOP
        EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
        EXECUTE format($p$
            CREATE POLICY tenant_isolation ON %I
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
            )
        $p$, t);
    END LOOP;
END $$;

-- 2. Bay codes and part SKUs only need to be unique inside one garage.
UPDATE workshop_bays b SET location_id = (
    SELECT l.location_id FROM workshop_locations l WHERE l.company_id = b.company_id ORDER BY l.location_id LIMIT 1
) WHERE b.location_id IS NULL;
ALTER TABLE workshop_bays ALTER COLUMN location_id SET NOT NULL;

UPDATE appointments a SET location_id = b.location_id
FROM workshop_bays b
WHERE a.location_id IS NULL AND b.company_id = a.company_id AND b.bay_id = a.bay_id;

ALTER TABLE appointments DROP CONSTRAINT IF EXISTS fk_appointments_bay_company;
ALTER TABLE workshop_bays DROP CONSTRAINT IF EXISTS workshop_bays_pkey;
ALTER TABLE workshop_bays ADD CONSTRAINT workshop_bays_pkey PRIMARY KEY (company_id, location_id, bay_id);
ALTER TABLE appointments ADD CONSTRAINT fk_appointments_bay_location
    FOREIGN KEY (company_id, location_id, bay_id) REFERENCES workshop_bays(company_id, location_id, bay_id) ON DELETE RESTRICT;

DROP INDEX IF EXISTS uq_inventory_company_sku;
CREATE UNIQUE INDEX IF NOT EXISTS uq_inventory_location_sku ON inventory_data(company_id, location_id, sku);

-- 3. A garage administrator added before this change belongs to the garage
--    their company had at the time (only when that company has one garage).
UPDATE company_memberships m SET location_id = only_garage.location_id
FROM (
    SELECT company_id, MIN(location_id) AS location_id
    FROM workshop_locations GROUP BY company_id HAVING COUNT(*) = 1
) only_garage
WHERE m.company_id = only_garage.company_id
  AND m.role = 'company_admin'
  AND m.location_id IS NULL;

-- Staff memberships follow the garage of their staff record.
UPDATE company_memberships m SET location_id = s.location_id
FROM staff_data s
WHERE m.location_id IS NULL AND m.role = 'staff'
  AND s.company_id = m.company_id AND s.staff_id = m.staff_id AND s.location_id IS NOT NULL;

-- One administrator per garage.
CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_garage_admin
    ON company_memberships(company_id, location_id)
    WHERE role = 'company_admin' AND is_active = TRUE AND location_id IS NOT NULL;
