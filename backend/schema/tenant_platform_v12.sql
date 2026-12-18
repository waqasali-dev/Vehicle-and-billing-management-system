-- There is no trial: every company is simply active until the platform
-- suspends or closes it.
UPDATE companies SET status='active', trial_ends_at=NULL, updated_at=CURRENT_TIMESTAMP WHERE status='trial';

-- A garage the owner deletes is closed, not erased: it disappears from the
-- app and its team can no longer sign in, but invoices, customers' service
-- history and past reports stay correct.
ALTER TABLE workshop_locations ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ;
ALTER TABLE workshop_locations ADD COLUMN IF NOT EXISTS closed_by BIGINT;
