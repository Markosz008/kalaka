import React from 'react';
import { lazyWithRetry } from '../lib/lazyWithRetry.js';
import { supabase } from '../lib/supabase.js';
import { triggerNewFavorPush } from '../lib/webPush.js';
import KalakaQuickComposer from './KalakaQuickComposer.jsx';
import FavorCard from './FavorCard.jsx';

const FavorsMap = lazyWithRetry(() => import('./FavorsMap.jsx'));

// Példák, hogy az új tag lássa, mire jó a Kaláka. Kattintásra kitöltik a fenti mezőt.
const FAVOR_EXAMPLES = [
  { mode: 'ask', label: 'Létrát', title: 'Kölcsönkérnék egy magasabb létrát pár órára' },
  { mode: 'ask', label: 'Fúrót, szerszámot', title: 'Kölcsönkérnék egy ütvefúrót egy délutánra' },
  { mode: 'ask', label: 'Csomagátvételt', title: 'Valaki el tudná hozni a csomagomat a postáról?' },
  { mode: 'ask', label: 'Segítséget pakoláshoz', title: 'Elkelne egy kis segítség pakolásban, kb. 1 óra' },
  { mode: 'offer', label: 'Bevásárlást a városból', title: 'Holnap megyek a belvárosba, szívesen hozok valamit' },
  { mode: 'offer', label: 'Egy holmit ajándékba', title: 'Elajándékoznám, ami nekem már nem kell:' }
];

export default function FavorsTabView({
  favors,
  myAgreements,
  kudosCountByUser,
  session,
  profile,
  onOpenAuthModal,
  onInspectUser,
  onStartFavorAgreement,
  onEditFavor,
  onDeleteFavor,
  onRefreshData,
  showNotice
}) {
  const [prefill, setPrefill] = React.useState(null);
  const pickExample = (ex) => {
    setPrefill({ ...ex, key: Date.now() });
    document.getElementById('kalaka-composer')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  return (
    <>
      <KalakaQuickComposer
        prefill={prefill}
        userZone={profile?.zone || 'Pismány'}
        onSubmitFavor={async ({ title, description, validMins, minHearts }) => {
          if (!session?.user) {
            onOpenAuthModal();
            return false;
          }
          const expIso = new Date(Date.now() + validMins * 60 * 1000).toISOString();
          const { data: inserted, error } = await supabase
            .from('favors')
            .insert({
              user_id: session.user.id,
              title,
              description,
              zone: profile?.zone || 'Pismány',
              min_favor_hearts: minHearts,
              expires_at: expIso
            })
            .select('id')
            .single();
          if (error) {
            showNotice(`Mentési hiba: ${error.message}`, 'err');
            return false;
          }
          if (inserted?.id) triggerNewFavorPush(supabase, inserted.id);
          showNotice('Kaláka-kiírás közzétéve ✓');
          await onRefreshData(session.user.id);
          return true;
        }}
      />

      <React.Suspense fallback={<div className="h-14 rounded-2xl bg-[#EAE5DC] border border-[#DFD9CE]" />}>
        <FavorsMap favors={favors} onSelectFavor={onStartFavorAgreement} />
      </React.Suspense>

      {favors.length === 0 ? (
        <div className="bg-white rounded-2xl p-4 border-2 border-dashed border-pilis/30 space-y-3">
          <div className="space-y-1">
            <div className="text-sm font-bold text-[#18261F]">
              Még nincs aktív Kaláka-kérés. Kérj vagy ajánlj fel valamit elsőként!
            </div>
            <p className="text-xs text-[#4A5850] leading-relaxed">
              A Kaláka a kis szomszédi szívességekre való: kölcsön egy szerszám, egy elhozott csomag,
              egy óra segítség. Válassz egy példát, és a fenti mezőben még átírhatod, mielőtt közzéteszed.
            </p>
          </div>
          {[
            ['ask', 'Kérnék:'],
            ['offer', 'Felajánlanék:']
          ].map(([mode, heading]) => (
            <div key={mode} className="space-y-1.5">
              <div className="text-[0.6875rem] font-bold uppercase tracking-wide text-[#5C6B62]">
                {heading}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {FAVOR_EXAMPLES.filter((ex) => ex.mode === mode).map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => pickExample(ex)}
                    className={`text-[0.6875rem] font-bold border px-2.5 py-1.5 rounded-lg transition ${
                      mode === 'offer'
                        ? 'bg-pilis-soft text-pilis border-pilis/20 hover:bg-pilis hover:text-white'
                        : 'bg-white text-[#18261F] border-[#DFD9CE] hover:bg-limestone'
                    }`}
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        favors.map((fav) => (
          <FavorCard
            key={fav.id}
            favor={fav}
            hasExistingAgreement={myAgreements.some((a) => a.favor_id === fav.id)}
            kudosCount={kudosCountByUser[fav.user_id] || 0}
            onInspectUser={onInspectUser}
            currentUserId={session?.user?.id || profile.id}
            currentUserZone={profile?.zone || ''}
            userFavorHearts={profile.favor_hearts}
            onStartFavorAgreement={onStartFavorAgreement}
            onEditFavor={onEditFavor}
            onDeleteFavor={onDeleteFavor}
          />
        ))
      )}
    </>
  );
}
