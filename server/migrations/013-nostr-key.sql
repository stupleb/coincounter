-- The key the Nostr channel sends from, made when first needed and kept when the channel is removed.
ALTER TABLE settings ADD COLUMN nostr_key TEXT NOT NULL DEFAULT '';
