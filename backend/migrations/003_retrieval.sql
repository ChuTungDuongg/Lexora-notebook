-- Links point to immutable block indices within the same page, in display order.
ALTER TABLE document_blocks ADD COLUMN row_links bigint[];
CREATE FUNCTION search_vector(body text) RETURNS tsvector
LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
    SELECT to_tsvector('pg_catalog.simple', normalize(regexp_replace(body, E'-\\r?\\n', '', 'g'), NFC))
$$;
CREATE INDEX idx_source_search ON document_blocks USING gin (search_vector(text));
CREATE INDEX idx_target_search ON translated_blocks USING gin (search_vector(target_text));
CREATE INDEX idx_table_labels ON document_blocks(page_id) WHERE row_links IS NOT NULL;
