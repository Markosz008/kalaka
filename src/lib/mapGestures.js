// Egységes "két ujjas" térképmozgatás az oldalba ágyazott térképekhez.
// Az oldalba ágyazott térképen egy ujjal az oldal görög, két ujjal (gépen Ctrl/⌘ + görgetéssel) a térkép mozog.
// Teljes képernyős módban kikapcsoljuk, mert ott nincs mit görgetni, és egy ujjal kényelmesebb.
export const COOPERATIVE_GESTURE_LOCALE = {
  'CooperativeGesturesHandler.MobileHelpText': 'Két ujjal mozgasd a térképet',
  'CooperativeGesturesHandler.WindowsHelpText': 'Ctrl + görgetés a nagyításhoz',
  'CooperativeGesturesHandler.MacHelpText': '⌘ + görgetés a nagyításhoz'
};

export function setCooperativeGestures(map, enabled) {
  const handler = map?.cooperativeGestures;
  if (!handler) return;
  try {
    if (enabled) handler.enable();
    else handler.disable();
  } catch {
    // régebbi térképmotor-verziónál nincs ilyen kezelő; ilyenkor marad az alapviselkedés
  }
}
