-- Company tax and registration numbers, printed on every invoice the
-- company's garages issue.
ALTER TABLE companies ADD COLUMN IF NOT EXISTS vat_number VARCHAR(40);
ALTER TABLE companies ADD COLUMN IF NOT EXISTS cr_number VARCHAR(40);
UPDATE companies SET vat_number = UPPER(TRIM(tax_identifier))
WHERE vat_number IS NULL AND tax_identifier IS NOT NULL AND TRIM(tax_identifier) <> '';
