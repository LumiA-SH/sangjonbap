-- Future gacha posts only; historical messages and delivery state are unchanged.
alter table public.mastodon_event add column post_payload jsonb;
alter table public.mastodon_event add constraint mastodon_event_post_payload_object
    check (post_payload is null or jsonb_typeof(post_payload) = 'object');
-- Existing RLS, grants, dedupe key and delivery leases remain unchanged.
