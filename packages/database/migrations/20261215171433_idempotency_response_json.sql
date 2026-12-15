-- R9: a key's first response is replayed exactly as it was sent. jsonb reorders an object's keys,
-- so the replayed body would differ from the first one in its bytes; json keeps the text as written.

alter table idempotency_records alter column response_body type json using response_body::json;
