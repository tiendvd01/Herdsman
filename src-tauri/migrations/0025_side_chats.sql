-- A side chat belongs to the session whose conversation it copied, and goes when that session is deleted.
ALTER TABLE sessions ADD COLUMN side_of TEXT REFERENCES sessions(id) ON DELETE CASCADE;
