-- A single opt-in SQLite audit archive. Native events keep NULL and expire as usual.
ALTER TABLE operation_logs ADD COLUMN legacy_id bigint UNIQUE;
