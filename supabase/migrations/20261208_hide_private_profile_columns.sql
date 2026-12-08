-- A tagok ne lássák egymás Telegram-azonosítóját és figyelmeztetés-számát.
-- Az app ezeket az oszlopokat a böngészőből nem olvassa (src/ alatt nincs rájuk hivatkozás),
-- a push-végpont pedig service role-lal fut, arra ez nem hat.
--
-- Szándékosan NEM vonjuk vissza:
--   is_suspended          – több RLS-szabály (rides/favors/agreements beszúrás) a hívó nevében olvassa
--   hidden_agreement_ids  – az app a saját profilnál olvassa; elrejtéséhez előbb RPC kell
--   email_notifications_enabled – az app a saját és más profilnál is lekéri

begin;

revoke select (telegram_chat_id, telegram_username, strike_count)
  on public.profiles from authenticated, anon;

commit;
