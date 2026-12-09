-- SMK-506: add watermark_events.token_signed.
--
-- GET /api/track/open has written token_signed: true on every insert since
-- commit f195ab03 (signed pixel tokens), but no migration ever added the
-- column. Postgres rejects each insert ("column does not exist"), the route
-- logs it and returns the pixel anyway, so every email open since that code
-- deployed has been dropped without an alert.
--
-- Safe to apply before or after any deploy: the column is additive, and the
-- default covers the rows written before signing, all of which came from
-- unsigned tokens.

alter table public.watermark_events
  add column if not exists token_signed boolean not null default false;

comment on column public.watermark_events.token_signed is
  'True when the open came from an HMAC-signed pixel token. The route rejects unsigned tokens, so new rows are always true; false marks rows from before signing (SMK-506).';

-- Verification: expect one row, data_type boolean, is_nullable NO, default false.
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'watermark_events'
  and column_name = 'token_signed';
