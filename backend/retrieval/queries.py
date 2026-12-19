"""All input values are bound. Materialize eligible versions before scoring."""

ACCESS = """
WITH principal AS (
 SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id
 WHERE u.id=%(uid)s AND s.id=%(sid)s AND u.status='active' AND u.role='user'
 AND s.revoked_at IS NULL AND s.expires_at>extract(epoch from statement_timestamp())
 AND s.permission_version=u.permission_version
), grants AS MATERIALIZED (
 SELECT resource_id,resource_type,owner_id FROM resource_access_grants
 WHERE grantee_user_id=%(uid)s AND permission='read' AND revoked_at IS NULL
 AND (expires_at IS NULL OR expires_at>extract(epoch from statement_timestamp()))
), books AS (
 SELECT n.id,n.owner_id, (n.owner_id=p.id OR EXISTS(
 SELECT FROM grants g WHERE g.owner_id=n.owner_id AND g.resource_type='notebook'
 AND g.resource_id=n.id)) AS allowed
 FROM notebooks n CROSS JOIN principal p WHERE n.status='active'
 AND (%(book)s::text IS NULL OR n.id=%(book)s)
), visible AS MATERIALIZED (
 SELECT v.id,v.document_id,v.version_number,v.page_count,v.status,d.status AS doc_status,
 row_number() over(partition by d.id order by
 (v.status='ready') DESC,v.version_number DESC) AS priority
 FROM books n JOIN documents d ON d.notebook_id=n.id AND d.owner_id=n.owner_id
 JOIN document_versions v ON v.document_id=d.id AND v.owner_id=d.owner_id
 WHERE d.status<>'archived' AND (%(book)s::text IS NULL OR n.allowed)
 AND (%(ids)s::text[] IS NULL OR v.id=ANY(%(ids)s))
 AND (n.allowed OR EXISTS(SELECT FROM grants g WHERE g.owner_id=v.owner_id AND
 ((g.resource_type='document' AND g.resource_id=d.id) OR
 (g.resource_type='document_version' AND g.resource_id=v.id))))
)
SELECT EXISTS(SELECT FROM principal) AS active,EXISTS(SELECT FROM books WHERE allowed) AS notebook_ok,
v.id, (v.status='ready' AND v.doc_status='ready' AND v.page_count=(
 SELECT count(*) FROM document_pages p WHERE p.document_version_id=v.id
 AND p.page_number<=v.page_count AND p.extraction_status<>'failed')) AS ready,
 EXISTS(SELECT FROM document_pages p WHERE p.document_version_id=v.id
 AND p.extraction_status='needs_ocr') AS ocr
FROM (SELECT 1) x LEFT JOIN visible v ON (%(ids)s::text[] IS NOT NULL OR priority=1)
"""

# Only use real, compatible translations. Pick the Reader's latest job per context
# *before* matching text, so an earlier edit cannot be resurrected by a keyword.
COMPATIBLE = """
WITH latest AS (
 SELECT DISTINCT ON (document_version_id) * FROM translation_jobs
 WHERE document_version_id=ANY(%(versions)s) AND context=%(context)s
 ORDER BY document_version_id,created_at DESC,created_seq DESC
), chosen AS MATERIALIZED (
 SELECT DISTINCT ON (t.block_id) t.job_id,t.block_id FROM latest l
 JOIN translation_jobs j ON j.document_version_id=l.document_version_id
 AND j.created_seq<=l.created_seq AND j.owner_id=l.owner_id AND j.context=l.context
 AND j.model=l.model AND j.provider_mode=l.provider_mode AND j.provider_model=l.provider_model
 AND j.profile_json=l.profile_json AND j.prompt_version=l.prompt_version
 AND j.source_language=l.source_language AND j.target_language=l.target_language
 JOIN translated_blocks t ON t.job_id=j.id
 WHERE l.model='lexora_ai' AND l.source_language='en' AND l.target_language='vi'
 AND l.provider_mode=%(provider)s AND l.provider_model=%(model)s
 AND l.profile_json=%(profile)s AND l.prompt_version=%(prompt)s
 AND l.provider_mode<>'mock' AND l.is_simulated=0 AND j.is_simulated=0 AND j.status='completed'
 ORDER BY t.block_id,t.edited_at DESC NULLS LAST,j.created_seq DESC
)
"""
TERMS = """q AS (
 SELECT string_agg(NULLIF(plainto_tsquery('simple',word)::text,''),' | ')::tsquery AS terms
 FROM unnest(%(words)s::text[]) AS word
)"""
SOURCE = (
    "WITH "
    + TERMS
    + """, matches AS MATERIALIZED (
 SELECT b.id,b.page_id,b.block_index,b.document_version_id,ts_rank(search_vector(b.text),q.terms) score
 FROM document_blocks b CROSS JOIN q
 WHERE b.document_version_id=ANY(%(versions)s) AND (%(page)s::int IS NULL OR b.page_number=%(page)s) AND search_vector(b.text) @@ q.terms
), candidates AS (
 SELECT coalesce(a.id,m.id) AS id,NULL::text AS aligned,sum(m.score) AS score
 FROM matches m LEFT JOIN document_blocks a ON a.page_id=m.page_id
 AND a.document_version_id=m.document_version_id AND a.row_links IS NOT NULL
 AND m.block_index=ANY(a.row_links) GROUP BY coalesce(a.id,m.id)
)"""
)
TARGET = (
    COMPATIBLE
    + ", "
    + TERMS
    + """, candidates AS (
 SELECT t.block_id AS id,CASE WHEN t.edited_at IS NULL THEN t.sentences_json END AS aligned,ts_rank(search_vector(t.target_text),q.terms) AS score
 FROM chosen JOIN translated_blocks t USING(job_id,block_id) CROSS JOIN q
 WHERE (%(page)s::int IS NULL OR EXISTS (SELECT FROM document_blocks b WHERE b.id=t.block_id AND b.page_number=%(page)s)) AND search_vector(t.target_text) @@ q.terms
)"""
)
DIRECT = "WITH candidates AS (SELECT %(block)s::text AS id,NULL::text AS aligned,1 AS score)"
LOAD = """
SELECT b.id,b.text,b.block_type,b.owner_id,b.document_version_id,b.page_number,b.block_index,b.sentences_json,
 b.normalized_bbox_json,b.row_links,v.version_number,v.document_id,d.title,d.notebook_id,c.score,c.aligned,
 (SELECT json_agg(json_build_object('id',x.id,'text',x.text,'normalized_bbox_json',x.normalized_bbox_json,
 'sentences_json',x.sentences_json) ORDER BY array_position(b.row_links,x.block_index))
 FROM document_blocks x WHERE x.page_id=b.page_id AND x.document_version_id=b.document_version_id
 AND x.block_index=ANY(b.row_links)) AS members
FROM candidates c JOIN document_blocks b ON b.id=c.id
JOIN document_pages p ON p.id=b.page_id AND p.document_version_id=b.document_version_id
 AND p.page_number=b.page_number AND p.extraction_status='extracted'
JOIN document_versions v ON v.id=b.document_version_id AND v.status='ready'
JOIN documents d ON d.id=v.document_id AND d.status='ready'
WHERE v.id=ANY(%(versions)s)
ORDER BY c.score DESC,v.content_hash,b.page_number,b.block_index,b.id LIMIT 20
"""
