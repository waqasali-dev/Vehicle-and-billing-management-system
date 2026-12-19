-- How a garage likes its scheduling screen: the view it opens on, what each
-- booking shows, and so on. Empty means the standard layout.
ALTER TABLE workshop_settings ADD COLUMN IF NOT EXISTS schedule_layout JSONB;
