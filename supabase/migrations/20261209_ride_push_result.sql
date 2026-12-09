-- Fuvar-értesítés eredménye hibakereséshez: hány feliratkozónak ment ki, és melyik
-- feliratkozásnál (push_subscriptions.id) mit válaszolt a push-szolgáltató.
-- Csak a szerver írja; végpontot és kulcsot nem tárol.
alter table public.rides add column if not exists push_result jsonb;
