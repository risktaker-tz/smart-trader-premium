-- The journal UI already writes through the membership-checked Premium API.
-- Keep existing read policy and all service-role grants. This revokes only
-- direct browser-role writes to member journal rows (no data changes).
REVOKE INSERT, UPDATE, DELETE ON TABLE public.journal_entries FROM PUBLIC, anon, authenticated;
