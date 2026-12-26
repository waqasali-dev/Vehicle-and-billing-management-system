-- Remarks: written by the technician on the job, checked by the admin, printed on the invoice.
ALTER TABLE work_order_data ADD COLUMN IF NOT EXISTS remarks TEXT;
