-- Membership-owned profiles let one global login hold different garage roles.
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS staff_id INT;
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS owner_id VARCHAR(30);
UPDATE company_memberships m SET staff_id=u.staff_id, owner_id=u.owner_id
FROM users u WHERE u.user_id=m.user_id AND m.company_id=1
  AND m.staff_id IS NULL AND m.owner_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_staff_company_staff_id ON staff_data(company_id,staff_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_owner_company_owner_id ON car_owners(company_id,owner_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_company_staff ON company_memberships(company_id,staff_id) WHERE staff_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_membership_company_owner ON company_memberships(company_id,owner_id) WHERE owner_id IS NOT NULL;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_membership_company_staff') THEN
    ALTER TABLE company_memberships ADD CONSTRAINT fk_membership_company_staff
      FOREIGN KEY(company_id,staff_id) REFERENCES staff_data(company_id,staff_id);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='fk_membership_company_owner') THEN
    ALTER TABLE company_memberships ADD CONSTRAINT fk_membership_company_owner
      FOREIGN KEY(company_id,owner_id) REFERENCES car_owners(company_id,owner_id);
  END IF;
END $$;

-- Bay labels can repeat in different garage companies. Appointments keep the
-- company boundary in their relationship instead of assuming globally unique B1.
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS appointments_bay_id_fkey;
ALTER TABLE appointments DROP CONSTRAINT IF EXISTS fk_appointments_bay_company;
ALTER TABLE workshop_bays DROP CONSTRAINT IF EXISTS workshop_bays_pkey;
ALTER TABLE workshop_bays ADD CONSTRAINT workshop_bays_pkey PRIMARY KEY(company_id,bay_id);
ALTER TABLE appointments ADD CONSTRAINT fk_appointments_bay_company
  FOREIGN KEY(company_id,bay_id) REFERENCES workshop_bays(company_id,bay_id) ON DELETE RESTRICT;

