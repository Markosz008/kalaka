begin;

revoke select on public.profiles from anon, authenticated;

grant select (
  id,
  display_name,
  zone,
  is_adult_confirmed,
  invited_by,
  is_gps_local_verified,
  telegram_chat_id,
  telegram_username,
  phone_verified,
  ride_hearts,
  favor_hearts,
  strike_count,
  is_suspended,
  created_at,
  updated_at,
  car_info,
  bio,
  is_admin,
  avatar_url,
  beta_approved,
  hidden_agreement_ids
) on public.profiles to authenticated;

commit;
