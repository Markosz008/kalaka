import React from 'react';
import { lazyWithRetry } from '../lib/lazyWithRetry.js';
import { supabase } from '../lib/supabase.js';
import { triggerNewFavorPush } from '../lib/webPush.js';
import KalakaQuickComposer from './KalakaQuickComposer.jsx';
import FavorCard from './FavorCard.jsx';
import { humanError } from '../lib/humanError.js';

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
        onSubmitFavor={async ({ title, description, validMins, minHearts, zone }) => {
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
              zone: zone || profile?.zone || 'Pismány',
              min_favor_hearts: minHearts,
              expires_at: expIso
            })
            .select('id')
            .single();
          if (error) {
            showNotice(`Mentési hiba: ${humanError(error)}`, 'err');
            return false;
          }
          if (inserted?.id) triggerNewFavorPush(supabase, inserted.id);
          showNotice('Kaláka-kiírás közzétéve ✓');
          await onRefreshData(session.user.id);
          return true;
        }}
      />

      {/* A térkép összecsukva indul (mint a Szakiknál), a „Térkép” gombbal nyílik */}
      <React.Suspense fallback={<div className="h-14 rounded-2xl bg-[#EAE5DC]" />}>
        <FavorsMap favors={favors} onSelectFavor={onStartFavorAgreement} />
      </React.Suspense>

      {favors.length === 0 ? (
        // Üres állapot: keret nélkül, egy rövid mondat és ötletek egy sorban (koppintásra a fenti mezőbe kerül)
        <div className="px-1 pt-2 space-y-2.5">
          <div>
            <div className="text-base font-bold text-[#18261F]">Legyél az első a környéken</div>
            <p className="text-sm text-[#5C6B62]">Egy ötletre koppintva a fenti mezőben átírhatod.</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {FAVOR_EXAMPLES.map((ex) => (
              <button
                key={ex.label}
                type="button"
                onClick={() => pickExample(ex)}
                className="text-sm font-semibold bg-white text-[#18261F] px-3.5 min-h-[36px] rounded-full shadow-sm transition active:scale-[0.97]"
              >
                {ex.mode === 'offer' && (
                  <span className="mr-1.5" aria-hidden="true">
                    🎁
                  </span>
                )}
                {ex.label}
              </button>
            ))}
          </div>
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
