-- Új Kaláka-kiírás értesítése: ezzel jelöljük, hogy egy kiírásról már kiment a push,
-- így egy kiírásról csak egyszer megy értesítés, és működik az óránkénti korlát.
alter table public.favors add column if not exists push_sent_at timestamptz;
