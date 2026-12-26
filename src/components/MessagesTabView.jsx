import React from 'react';
import AvatarBadge from './AvatarBadge.jsx';

const HU_MONTHS = ['jan.', 'febr.', 'márc.', 'ápr.', 'máj.', 'jún.', 'júl.', 'aug.', 'szept.', 'okt.', 'nov.', 'dec.'];

// Az utolsó tevékenység ideje röviden: „14:32”, „tegnap”, „dec. 20.”
function formatWhen(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const now = new Date();
  const startOf = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86400000);
  if (diff <= 0) return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  if (diff === 1) return 'tegnap';
  return `${HU_MONTHS[d.getMonth()]} ${d.getDate()}.`;
}

// Beszélgetéslista: az egész sor nyitja a csevegést; törlés a csevegés ⋯ menüjében.
export default function MessagesTabView({ visibleAgreements, onOpenAgreement, showPushBanner, onOpenPushSettings }) {
  return (
    <div className="space-y-3">
      <h2 className="font-display font-extrabold text-lg px-1">Beszélgetéseim</h2>

      {showPushBanner && onOpenPushSettings && (
        <button
          type="button"
          onClick={onOpenPushSettings}
          className="w-full bg-white rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-left transition active:scale-[0.98]"
        >
          <span className="text-sm text-[#18261F]">
            Értesítés új üzenetről
            <span className="block text-xs text-[#5C6B62]">zárt appnál is szólunk</span>
          </span>
          <span className="relative w-12 h-7 rounded-full bg-[#DFD9CE] shrink-0" aria-hidden="true">
            <span className="absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow" />
          </span>
        </button>
      )}

      {visibleAgreements.length === 0 ? (
        <div className="bg-white rounded-2xl px-4 py-6 text-center">
          <div className="font-bold text-[#18261F]">Még nincs beszélgetésed</div>
          <p className="text-sm text-[#5C6B62] mt-0.5">Csatlakozz egy fuvarhoz vagy Kaláka-kéréshez.</p>
        </div>
      ) : (
        <ul className="bg-white rounded-2xl overflow-hidden divide-y divide-[#ECE7DC]">
          {visibleAgreements.map((agr) => {
            const isDone = agr.status === 'completed' || agr.status === 'cancelled';
            return (
              <li key={agr.id}>
                <button
                  type="button"
                  onClick={() => onOpenAgreement(agr)}
                  className="w-full flex items-center gap-3 px-4 py-3 text-left transition [@media(hover:hover)]:hover:bg-[#F8F6F1] active:bg-[#F2EFE8]"
                >
                  <span className="relative shrink-0">
                    <AvatarBadge src={agr.partner_avatar} name={agr.partner_name} sizeClass="w-10 h-10 text-sm" />
                    {agr.has_unread && (
                      <span className="absolute -top-0.5 -right-0.5 w-3 h-3 rounded-full bg-terracotta ring-2 ring-white" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span className={`text-sm truncate ${agr.has_unread ? 'font-extrabold' : 'font-bold'} text-[#18261F]`}>
                        {agr.partner_name}
                      </span>
                      {isDone && (
                        <span
                          className={`text-xs font-semibold px-2 rounded-full shrink-0 ${
                            agr.status === 'cancelled' ? 'bg-[#EFEBE3] text-[#5C6B62]' : 'bg-pilis-soft text-pilis'
                          }`}
                        >
                          {agr.status === 'cancelled' ? 'Lemondva' : 'Lezárva'}
                        </span>
                      )}
                    </span>
                    <span
                      className={`block text-xs truncate ${
                        agr.has_unread ? 'font-bold text-[#18261F]' : 'text-[#5C6B62]'
                      }`}
                    >
                      {agr.last_message_body || agr.title}
                    </span>
                  </span>
                  <span className={`text-xs shrink-0 ${agr.has_unread ? 'font-bold text-terracotta' : 'text-[#9AA59E]'}`}>
                    {formatWhen(agr.last_activity_at)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
