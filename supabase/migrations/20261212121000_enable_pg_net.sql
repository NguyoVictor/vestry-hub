-- 12 Dec 2026: the queue crons call Edge Functions with net.http_post, but no migration
-- ever enabled pg_net (it was turned on by hand on the old project). Without it,
-- private.invoke_queue_worker fails and no queued email is sent.
create extension if not exists pg_net;
