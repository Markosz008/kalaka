// A profiles táblát a jogosultságok miatt csak felsorolt oszlopokkal lehet olvasni
// (lásd 20261207_security_audit_fixes_p3 és 20261208_hide_private_profile_columns).
// A select('*') ezért "permission denied" hibát ad – mindig ezt a listát használd.
export const OWN_PROFILE_COLUMNS =
  'id, display_name, zone, bio, car_info, avatar_url, ride_hearts, favor_hearts, ' +
  'is_gps_local_verified, is_admin, beta_approved, invited_by, hidden_agreement_ids, ' +
  'email_notifications_enabled, created_at';
