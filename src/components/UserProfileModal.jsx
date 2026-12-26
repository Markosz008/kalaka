import React, { useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase.js';
import { SZENTENDRE_ZONES } from '../constants/szentendreData.js';
import { OWN_PROFILE_COLUMNS } from '../lib/profileColumns.js';
import AvatarBadge from './AvatarBadge.jsx';
import AvatarCropModal from './AvatarCropModal.jsx';
import { unsubscribeFromWebPush } from '../lib/webPush.js';
import ScrollLock from './ScrollLock.jsx';
import { humanError } from '../lib/humanError.js';

export default function UserProfileModal({
  userId,
  initialName,
  initialZone,
  currentUser,
  onClose,
  onProfileUpdated,
  pushEnabled,
  onOpenPushSettings
}) {
  const [profileData, setProfileData] = useState(null);
  const [kudosList, setKudosList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [copiedCode, setCopiedCode] = useState(false);
  const [inviterName, setInviterName] = useState(null);
  const [feedback, setFeedback] = useState(null);

  const isOwnProfile = Boolean(currentUser?.id && userId === currentUser.id);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [editZone, setEditZone] = useState('Pismány');
  const [editBio, setEditBio] = useState('');
  const [editCar, setEditCar] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [pendingAvatarFile, setPendingAvatarFile] = useState(null);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [savingEmailPref, setSavingEmailPref] = useState(false);
  const avatarInputRef = useRef(null);

  useEffect(() => {
    if (!userId || !supabase) return;
    let mounted = true;

    (async () => {
      setLoading(true);
      const [{ data: prof }, { data: rawKudos }, ownInviteRes] = await Promise.all([
        supabase
          .from('profiles')
          .select('id, display_name, zone, bio, car_info, avatar_url, ride_hearts, favor_hearts, invited_by, email_notifications_enabled, created_at')
          .eq('id', userId)
          .maybeSingle(),
        supabase
          .from('kudos')
          .select('*')
          .eq('receiver_id', userId),
        isOwnProfile ? supabase.rpc('get_my_invite_code') : Promise.resolve({ data: null })
      ]);

      let resolvedKudos = [];
      if (rawKudos && rawKudos.length > 0) {
        const giverIds = Array.from(
          new Set(rawKudos.map((k) => k.giver_id || k.sender_id).filter(Boolean))
        );
        const giverMap = {};
        if (giverIds.length > 0) {
          const { data: givers } = await supabase
            .from('profiles')
            .select('id, display_name, zone')
            .in('id', giverIds);
          (givers || []).forEach((g) => {
            giverMap[g.id] = g;
          });
        }
        resolvedKudos = rawKudos.map((k, idx) => {
          const gid = k.giver_id || k.sender_id;
          return {
            id: k.id || `kudos-${idx}`,
            kudos_type: k.kudos_type || k.type || 'ride',
            giver: gid ? giverMap[gid] || null : null
          };
        });
      }

      if (!mounted) return;
      if (prof) {
        setProfileData({ ...prof, invite_code: isOwnProfile ? ownInviteRes?.data || null : null });
        if (prof.invited_by) {
          const { data: inv } = await supabase
            .from('profiles')
            .select('display_name, zone')
            .eq('id', prof.invited_by)
            .maybeSingle();
          if (mounted && inv?.display_name) {
            setInviterName(`${inv.display_name}${inv.zone ? ' • ' + inv.zone : ''}`);
          }
        }
        setEditName(prof.display_name || '');
        setEditZone(prof.zone || 'Pismány');
        setEditBio(prof.bio || '');
        setEditCar(prof.car_info || '');
      }
      setKudosList(resolvedKudos);
      setLoading(false);
    })();

    return () => {
      mounted = false;
    };
  }, [userId, isOwnProfile]);

  if (!userId) return null;

  const cleanInitialName = (initialName || '').split('•')[0].trim();
  const displayName = profileData?.display_name || cleanInitialName || 'Szentendrei lakos';
  const displayZone =
    profileData?.zone ||
    initialZone ||
    ((initialName || '').includes('•') ? initialName.split('•')[1].trim() : 'Szentendre');

  const listRideCount = kudosList.filter((k) => k.kudos_type === 'ride').length;
  const listFavorCount = kudosList.filter((k) => k.kudos_type === 'favor').length;

  const rideKudosCount = Math.max(profileData?.ride_hearts || 0, listRideCount);
  const favorKudosCount = Math.max(profileData?.favor_hearts || 0, listFavorCount);
  const totalKudos = rideKudosCount + favorKudosCount;

  const joinedLabel = profileData?.created_at
    ? new Date(profileData.created_at).toLocaleDateString('hu-HU', {
        year: 'numeric',
        month: 'long'
      })
    : '2026. november';

  const handleSaveOwnProfile = async (e) => {
    e.preventDefault();
    if (!isOwnProfile || !supabase) return;
    const cleanName = editName.trim();
    if (cleanName.length < 2) {
      setFeedback({ type: 'err', text: 'A neved legyen legalább 2 karakter.' });
      return;
    }
    setSaving(true);
    setFeedback(null);
    const patch = {
      display_name: cleanName,
      zone: editZone,
      bio: editBio.trim() || null,
      car_info: editCar.trim() || null
    };

    const { data, error } = await supabase
      .from('profiles')
      .update(patch)
      .eq('id', userId)
      .select(OWN_PROFILE_COLUMNS)
      .single();

    setSaving(false);
    if (error) {
      const isDup =
        error.code === '23505' ||
        String(error.message || '').toLowerCase().includes('profiles_display_name_unique');
      setFeedback({
        type: 'err',
        text: isDup
          ? 'Ez a név már foglalt — tegyél hozzá egy kezdőbetűt (pl. Péter K.).'
          : `Mentési hiba: ${humanError(error)}`
      });
      return;
    }
    setProfileData(data);
    setEditing(false);
    if (onProfileUpdated) onProfileUpdated(data);
  };

  const handleAvatarFileSelected = (e) => {
    const file = e.target.files?.[0];
    if (!file || !isOwnProfile || !supabase) return;
    setPendingAvatarFile(file);
    e.target.value = '';
  };

  const handleConfirmCroppedAvatar = async (blob) => {
    if (!blob || !isOwnProfile || !supabase) return;
    setPendingAvatarFile(null);
    setUploadingAvatar(true);
    setFeedback(null);
    try {
      const filePath = `${userId}/avatar_${Date.now()}.jpg`;
      const { error: upErr } = await supabase.storage
        .from('avatars')
        .upload(filePath, blob, { contentType: 'image/jpeg', upsert: true });
      if (upErr) throw upErr;

      const { data: pub } = supabase.storage.from('avatars').getPublicUrl(filePath);
      const avatarUrl = pub?.publicUrl;
      const { data: updatedProf, error: dbErr } = await supabase
        .from('profiles')
        .update({ avatar_url: avatarUrl })
        .eq('id', userId)
        .select(OWN_PROFILE_COLUMNS)
        .single();
      if (dbErr) throw dbErr;
      setProfileData(updatedProf);
      if (onProfileUpdated) onProfileUpdated(updatedProf);
      setFeedback({ type: 'ok', text: 'Profilkép frissítve ✓' });
    } catch (err) {
      setFeedback({ type: 'err', text: `Képfeltöltési hiba: ${humanError(err)}` });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleDeleteOwnAccount = async () => {
    if (!isOwnProfile || !supabase || !userId) return;
    if (!confirmDeleteAccount) {
      setConfirmDeleteAccount(true);
      setTimeout(() => setConfirmDeleteAccount(false), 4500);
      return;
    }
    setDeletingAccount(true);
    try {
      try {
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          const sub = await reg.pushManager.getSubscription();
          if (sub) {
            const ep = sub.endpoint;
            await sub.unsubscribe().catch(() => {});
            await supabase.from('push_subscriptions').delete().eq('user_id', userId).eq('endpoint', ep);
          }
        }
      } catch {}

      try {
        const { data: profRow } = await supabase
          .from('profiles')
          .select('avatar_url')
          .eq('id', userId)
          .maybeSingle();
        if (profRow?.avatar_url) {
          const parts = profRow.avatar_url.split('/object/public/avatars/');
          if (parts[1]) {
            const storagePath = decodeURIComponent(parts[1].split('?')[0]);
            await supabase.storage.from('avatars').remove([storagePath]);
          }
        }
      } catch {}

      try {
        localStorage.removeItem(`kalaka_read_${userId}`);
        localStorage.removeItem(`kalaka_hidden_${userId}`);
        localStorage.removeItem(`kalaka_routines_${userId}`);
        Object.keys(localStorage).forEach((k) => {
          if (k.startsWith('kalaka_') && k.includes(userId)) {
            localStorage.removeItem(k);
          }
        });
      } catch {}

      const { error } = await supabase.rpc('delete_my_account');
      if (error) throw error;
      await supabase.auth.signOut();
      onClose();
    } catch (err) {
      setFeedback({ type: 'err', text: `Hiba a törléskor: ${humanError(err)}` });
      setDeletingAccount(false);
    }
  };

  const handleToggleEmailNotifications = async () => {
    if (!supabase || !isOwnProfile || savingEmailPref) return;
    const nextVal = !(profileData?.email_notifications_enabled !== false);
    setSavingEmailPref(true);
    setFeedback(null);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ email_notifications_enabled: nextVal })
        .eq('id', userId);
      if (error) throw error;
      const updated = { ...profileData, email_notifications_enabled: nextVal };
      setProfileData(updated);
      if (onProfileUpdated) onProfileUpdated(updated);
      setFeedback({
        type: 'ok',
        text: nextVal ? 'E-mail értesítések bekapcsolva.' : 'E-mail értesítések kikapcsolva.'
      });
    } catch (err) {
      setFeedback({ type: 'err', text: `Hiba a mentéskor: ${humanError(err)}` });
    } finally {
      setSavingEmailPref(false);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    await unsubscribeFromWebPush(supabase, currentUser?.id).catch(() => {});
    await supabase.auth.signOut();
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 bg-black/50 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4"
    >
      <ScrollLock />
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-limestone w-full max-w-md rounded-t-3xl sm:rounded-3xl p-4 sm:p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] space-y-4 shadow-2xl kalaka-sheet overflow-y-auto box-border"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative shrink-0">
              <AvatarBadge
                src={profileData?.avatar_url}
                name={displayName}
                sizeClass="w-14 h-14 text-lg shadow"
              />
              {isOwnProfile && (
                <>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleAvatarFileSelected}
                    className="hidden"
                  />
                  <button
                    type="button"
                    disabled={uploadingAvatar}
                    onClick={() => avatarInputRef.current?.click()}
                    aria-label="Profilfotó cseréje"
                    className="absolute -right-1 -bottom-1 w-7 h-7 rounded-full bg-white shadow grid place-items-center text-sm"
                  >
                    {uploadingAvatar ? '…' : '📷'}
                  </button>
                </>
              )}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h3 className="font-display font-extrabold text-lg text-[#18261F] truncate">
                  {displayName}
                </h3>
              </div>
              <div className="text-xs text-[#5C6B62] mt-0.5">
                {displayZone} · tag {joinedLabel} óta
                {inviterName ? ` • Meghívta: ${inviterName}` : ''}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-sm font-bold text-[#5C6B62] hover:text-black px-2 py-1 shrink-0"
          >
            Bezárás ✕
          </button>
        </div>

        <div className="bg-white rounded-2xl grid grid-cols-3 divide-x divide-[#ECE7DC] py-2.5 text-center">
          {[
            [totalKudos, 'köszönet'],
            [rideKudosCount, 'fuvar'],
            [favorKudosCount, 'kaláka-segítség']
          ].map(([n, lbl]) => (
            <div key={lbl}>
              <div className="font-display font-extrabold text-xl text-[#18261F]">{n}</div>
              <div className="text-xs text-[#5C6B62]">{lbl}</div>
            </div>
          ))}
        </div>

        {!editing ? (
          <>
            <div className="bg-white rounded-2xl p-3.5 space-y-2">
              {profileData?.bio ? (
                <p className="text-sm text-[#18261F] leading-relaxed">{profileData.bio}</p>
              ) : isOwnProfile ? (
                <p className="text-sm text-[#5C6B62]">
                  <span className="italic">Még nincs bemutatkozásod.</span>{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setEditing(true);
                    }}
                    className="font-bold text-pilis not-italic"
                  >
                    Megírom ›
                  </button>
                </p>
              ) : (
                <p className="text-sm text-[#5C6B62] italic">Nincs megadva bemutatkozás.</p>
              )}
              {profileData?.car_info && (
                <div className="text-sm text-[#18261F]">🚗 {profileData.car_info}</div>
              )}
            </div>

            {feedback && (
              <div
                className={`text-xs font-semibold px-3 py-2 rounded-xl ${
                  feedback.type === 'err' ? 'text-red-900 bg-red-50' : 'text-pilis bg-pilis-soft'
                }`}
              >
                {feedback.text}
              </div>
            )}

            {isOwnProfile && (
              <div className="space-y-1.5">
                <div className="text-xs font-bold text-[#5C6B62] px-1">Beállítások</div>
                <div className="bg-white rounded-2xl px-4 divide-y divide-[#ECE7DC]">
                  {profileData?.invite_code && (
                    <div className="flex items-center justify-between gap-2 py-3 text-sm">
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard?.writeText(profileData.invite_code);
                          setCopiedCode(true);
                          setTimeout(() => setCopiedCode(false), 2000);
                        }}
                        className="text-left text-[#18261F]"
                      >
                        Meghívókód{' '}
                        <span className="font-mono font-bold">{copiedCode ? 'másolva ✓' : profileData.invite_code}</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const inviteUrl = `${window.location.origin}/?meghivo=${encodeURIComponent(profileData.invite_code)}`;
                          const text = `Csatlakozz a Kaláka Szentendre szomszédsági közösséghez! Ezzel a meghívóval egyből be tudsz lépni (${profileData.invite_code}):`;
                          if (navigator.share) {
                            try {
                              await navigator.share({ title: 'Kaláka Szentendre meghívó', text, url: inviteUrl });
                              return;
                            } catch {}
                          }
                          navigator.clipboard?.writeText(`${text} ${inviteUrl}`);
                          setCopiedCode(true);
                          setTimeout(() => setCopiedCode(false), 2000);
                        }}
                        className="font-bold text-pilis min-h-[36px] px-1"
                      >
                        Küldés ›
                      </button>
                    </div>
                  )}
                  {onOpenPushSettings && (
                    <button
                      type="button"
                      onClick={onOpenPushSettings}
                      className="w-full flex items-center justify-between gap-2 py-3 text-sm text-left"
                    >
                      <span className="text-[#18261F]">Telefonos értesítés</span>
                      <span className={`font-bold ${pushEnabled ? 'text-[#5C6B62]' : 'text-pilis'}`}>
                        {pushEnabled ? 'Bekapcsolva ›' : 'Bekapcsolás ›'}
                      </span>
                    </button>
                  )}
                  <div className="flex items-center justify-between gap-2 py-3 text-sm">
                    <span className="text-[#18261F]">
                      E-mail értesítés
                      <span className="block text-xs text-[#5C6B62]">ha nincs telefonos</span>
                    </span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={profileData?.email_notifications_enabled !== false}
                      aria-label="E-mail értesítés üzenetekről"
                      disabled={savingEmailPref}
                      onClick={handleToggleEmailNotifications}
                      className={`relative w-12 h-7 rounded-full transition shrink-0 ${
                        profileData?.email_notifications_enabled !== false ? 'bg-pilis' : 'bg-[#DFD9CE]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${
                          profileData?.email_notifications_enabled !== false ? 'translate-x-5' : ''
                        }`}
                      />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setFeedback(null);
                      setEditing(true);
                    }}
                    className="w-full flex items-center justify-between gap-2 py-3 text-sm text-left"
                  >
                    <span className="text-[#18261F]">Adatlap szerkesztése</span>
                    <span className="text-[#9AA59E]">›</span>
                  </button>
                </div>
              </div>
            )}
          </>
        ) : (
          <form
            onSubmit={handleSaveOwnProfile}
            className="bg-white rounded-2xl p-3.5 space-y-2.5"
          >
            <div className="text-xs font-bold text-[#18261F]">
              Adatlap szerkesztése
            </div>
            {feedback?.type === 'err' && (
              <div className="text-xs font-semibold text-red-900 bg-red-50 border border-red-200 px-3 py-1.5 rounded-xl">
                {feedback.text}
              </div>
            )}
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-bold text-[#5C6B62] block mb-1">
                  Neved
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full bg-limestone rounded-xl px-3 py-2 text-sm font-semibold"
                />
              </div>
              <div>
                <label className="text-xs font-bold text-[#5C6B62] block mb-1">
                  Városrész
                </label>
                <select
                  value={editZone}
                  onChange={(e) => setEditZone(e.target.value)}
                  className="w-full bg-limestone rounded-xl px-3 py-2 text-sm font-semibold"
                >
                  {SZENTENDRE_ZONES.map((z) => (
                    <option key={z.id} value={z.name}>
                      {z.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="text-xs font-bold text-[#5C6B62] block mb-1">
                Bemutatkozás
              </label>
              <textarea
                rows={2}
                value={editBio}
                onChange={(e) => setEditBio(e.target.value)}
                placeholder="Pl. Hétköznap reggel a HÉV-hez járok"
                className="w-full bg-limestone rounded-xl px-3 py-2 text-xs"
              />
            </div>

            <div>
              <label className="text-xs font-bold text-[#5C6B62] block mb-1">
                Autód (opcionális)
              </label>
              <input
                type="text"
                value={editCar}
                onChange={(e) => setEditCar(e.target.value)}
                placeholder="Pl. Kék kombi / Fehér Swift"
                className="w-full bg-limestone rounded-xl px-3 py-2 text-xs font-semibold"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setEditing(false);
                }}
                className="flex-1 bg-limestone text-[#5C6B62] font-bold text-xs py-2.5 rounded-xl"
              >
                Mégse
              </button>
              <button
                type="submit"
                disabled={saving}
                className="flex-1 bg-pilis text-white font-bold text-xs py-2.5 rounded-xl"
              >
                {saving ? 'Mentés...' : 'Mentés'}
              </button>
            </div>
          </form>
        )}

        {!loading && kudosList.length > 0 && (
          <div className="bg-white rounded-2xl p-3.5 space-y-2">
            <div className="text-xs font-bold text-[#5C6B62]">
              Legutóbbi visszaigazolások ({kudosList.length})
            </div>
            <div className="space-y-1.5">
              {kudosList.slice(0, 6).map((k) => (
                <div
                  key={k.id}
                  className="flex items-center justify-between text-xs bg-limestone px-3 py-2 rounded-xl border border-[#ECE7DC]"
                >
                  <div className="font-semibold text-[#18261F]">
                    ✓ {k.giver?.display_name || 'Szomszéd'}
                    {k.giver?.zone ? ` (${k.giver.zone})` : ''}
                  </div>
                  <span className="text-xs font-bold text-pilis bg-pilis-soft px-2 py-0.5 rounded-full">
                    {k.kudos_type === 'ride' ? 'Fuvar' : 'Kaláka'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {isOwnProfile && !editing && (
          <div className="pt-1 flex items-center justify-between gap-2 px-1">
            <button
              type="button"
              onClick={handleSignOut}
              className="text-sm font-bold text-red-800 min-h-[36px]"
            >
              Kilépés
            </button>
            <button
              type="button"
              disabled={deletingAccount}
              onClick={handleDeleteOwnAccount}
              className={`text-xs font-semibold px-3 py-1.5 rounded-lg transition ${
                confirmDeleteAccount
                  ? 'bg-red-700 text-white font-bold'
                  : 'text-[#5C6B62] hover:text-red-700 underline decoration-[#DFD9CE]'
              }`}
            >
              {deletingAccount
                ? 'Adatok törlése...'
                : confirmDeleteAccount
                ? 'Biztosan végleg törlöd a fiókodat? Koppints újra ✕'
                : 'Fiók és adatok végleges törlése'}
            </button>
          </div>
        )}
      </div>

      {pendingAvatarFile && (
        <AvatarCropModal
          file={pendingAvatarFile}
          onCancel={() => setPendingAvatarFile(null)}
          onConfirm={handleConfirmCroppedAvatar}
        />
      )}
    </div>
  );
}
