ALTER TABLE chat_events
 ADD COLUMN timestamp_ms bigint,
 ADD COLUMN step_id integer,
 ADD COLUMN duration_ms integer,
 ADD COLUMN sources_count integer,
 ADD COLUMN page_number integer;

ALTER TABLE chat_events
 ALTER COLUMN timestamp_ms SET DEFAULT floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint;
