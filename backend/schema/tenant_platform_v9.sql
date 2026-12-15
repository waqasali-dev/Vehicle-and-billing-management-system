-- Customers can remove a car from their account. A car with service history
-- stays on the garage's records (only hidden from the customer); checking it
-- in again brings it back.
ALTER TABLE vehicles ADD COLUMN IF NOT EXISTS owner_removed_at TIMESTAMPTZ;

-- Administrator names, and up to two administrators per garage that the owner
-- can disable, re-enable, replace or remove (removed ones stay for the audit trail).
ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(150);
ALTER TABLE company_memberships ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
DROP INDEX IF EXISTS uq_membership_garage_admin;
