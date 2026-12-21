ALTER TABLE translated_blocks
    ADD COLUMN original_target_text TEXT,
    ADD COLUMN edit_revision INTEGER NOT NULL DEFAULT 0 CHECK (edit_revision >= 0);
