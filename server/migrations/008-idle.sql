-- Minutes without activity before a browser is signed out; 0 for never.
ALTER TABLE settings ADD COLUMN idle_minutes INTEGER NOT NULL DEFAULT 0 CHECK (idle_minutes BETWEEN 0 AND 1440);

-- When the session last made a request.
ALTER TABLE sessions ADD COLUMN seen_at TEXT;
