import { isFixed, isPersonal } from './stepTiming.js';
import { fromMinutes, toMinutes } from './time.js';

/**
 * Heures d'arrivée et de départ d'un séjour (Trip.arrivalTime, le premier
 * jour ; Trip.departureTime, le dernier jour), facultatives : sans elles, les
 * journées sont complètes. Avec elles, la génération ne propose rien avant
 * l'arrivée (trajet depuis l'hébergement compris) et seulement des activités
 * finies rules.trip.departureMarginMin avant le départ (marge pour le trajet).
 * Heures "HH:mm" dans le fuseau du séjour.
 */

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Durée minimale d'un créneau de visite gardé le jour d'arrivée (avant le créneau suivant) ou de départ (avant la fin des activités). */
export const MIN_SLOT_MIN = 60;

/** Créneaux du gabarit d'une journée, dans l'ordre. */
const SLOT_ORDER = ['culture', 'lunch', 'outdoor', 'relax', 'dinner'];

/** Heure d'arrivée ou de départ valide ("HH:mm"). */
export const isStayTime = (value) => typeof value === 'string' && HHMM.test(value);

/**
 * Erreurs des heures saisies : { champ: clé de traduction } (tripForm.errors.*).
 * Champs vides : aucune heure (facultatives). Séjour d'un seul jour avec les
 * deux heures : le départ doit suivre l'arrivée.
 * @param {{ startDate?: string, endDate?: string, arrivalTime?: string, departureTime?: string }} input
 * @returns {Record<string, string>}
 */
export function stayHoursErrors({ startDate, endDate, arrivalTime, departureTime }) {
  const errors = {};
  if (arrivalTime && !isStayTime(arrivalTime)) errors.arrivalTime = 'timeInvalid';
  if (departureTime && !isStayTime(departureTime)) errors.departureTime = 'timeInvalid';
  if (errors.arrivalTime || errors.departureTime || !arrivalTime || !departureTime) return errors;
  if (startDate && startDate === endDate && departureTime <= arrivalTime) errors.departureTime = 'departureBeforeArrival';
  return errors;
}

/**
 * Plage des activités d'une journée, en minutes depuis minuit : from = heure
 * d'arrivée (premier jour), to = heure de départ moins
 * rules.trip.departureMarginMin (dernier jour) ; null = sans limite.
 * @param {{ startDate: string, endDate: string, arrivalTime?: string, departureTime?: string }} trip
 * @param {string} date "YYYY-MM-DD"
 * @returns {{ from: number | null, to: number | null }}
 */
export function stayWindow(trip, date, rules) {
  const from = date === trip.startDate && isStayTime(trip.arrivalTime) ? toMinutes(trip.arrivalTime) : null;
  const to = date === trip.endDate && isStayTime(trip.departureTime) ? Math.max(0, toMinutes(trip.departureTime) - rules.trip.departureMarginMin) : null;
  return { from, to };
}

/**
 * Gabarit du jour d'arrivée : chaque créneau commence au plus tôt à
 * l'arrivée plus rules.trip.arrivalMarginMin (poser ses bagages, rejoindre
 * la première étape). Sont retirés (skipped) : un créneau de visite ou le
 * dîner s'il ne reste pas MIN_SLOT_MIN avant le créneau suivant du gabarit ;
 * le déjeuner s'il commencerait après la fin de sa plage (lunchLatest).
 * Sans heure d'arrivée : gabarit inchangé.
 * @param {Record<string, string>} slots heures "HH:mm" du gabarit (culture, lunch, outdoor, relax, dinner)
 * @param {number | null} from heure d'arrivée (minutes), stayWindow
 * @param {string} lunchLatest heure "HH:mm" de fin de la plage du déjeuner
 * @returns {{ slots: Record<string, string>, skipped: Set<string> }}
 */
export function arrivalSlots(slots, from, lunchLatest, rules) {
  const skipped = new Set();
  if (from === null) return { slots, skipped };
  const earliest = from + rules.trip.arrivalMarginMin;
  const out = { ...slots };
  SLOT_ORDER.forEach((name, i) => {
    const time = toMinutes(slots[name]);
    const next = SLOT_ORDER[i + 1];
    if (name === 'lunch') {
      if (Math.max(time, earliest) > toMinutes(lunchLatest)) skipped.add(name);
    } else if (next && toMinutes(slots[next]) < earliest + MIN_SLOT_MIN) skipped.add(name);
    if (!skipped.has(name)) out[name] = fromMinutes(Math.max(time, earliest));
  });
  return { slots: out, skipped };
}

/**
 * Gabarit du jour de départ : un créneau de visite qui ne finirait pas avant
 * `to` (au moins MIN_SLOT_MIN) est avancé, jamais avant le premier créneau du
 * gabarit (culture) ni avant la fin estimée du créneau gardé précédent
 * (visite : MIN_SLOT_MIN ; repas : durée conseillée), sinon retiré ; un repas
 * qui ne tiendrait pas sa durée minimale avant `to` est retiré (jamais
 * avancé : heures du pays). Les créneaux déjà retirés (skipped, jour
 * d'arrivée) sont ignorés. Sans heure de départ : gabarit inchangé.
 * @param {Record<string, string>} slots heures "HH:mm" du gabarit
 * @param {number | null} to fin des activités (minutes), stayWindow
 * @param {Set<string>} skipped créneaux déjà retirés (non modifié)
 * @returns {{ slots: Record<string, string>, skipped: Set<string> }}
 */
export function departureSlots(slots, to, skipped, rules) {
  if (to === null) return { slots, skipped };
  const out = { ...slots };
  const removed = new Set(skipped);
  const meals = { lunch: rules.durations.restaurant, dinner: rules.durations.dinner };
  let floor = toMinutes(slots.culture);
  for (const name of SLOT_ORDER.filter((n) => !removed.has(n))) {
    const time = toMinutes(slots[name]);
    if (meals[name]) {
      if (time + meals[name].minimumMin > to) removed.add(name);
      else floor = time + meals[name].recommendedMin;
      continue;
    }
    const start = Math.max(Math.min(time, to - MIN_SLOT_MIN), floor);
    if (start + MIN_SLOT_MIN > to) removed.add(name);
    else {
      out[name] = fromMinutes(start);
      floor = start + MIN_SLOT_MIN;
    }
  }
  return { slots: out, skipped: removed };
}

/**
 * Gabarit d'une journée selon les heures du séjour : jour d'arrivée
 * (arrivalSlots), puis jour de départ (departureSlots) ; les deux pour un
 * séjour d'un jour.
 * @param {Record<string, string>} slots
 * @param {{ from: number | null, to: number | null }} stay stayWindow
 * @param {string} lunchLatest fin de la plage du déjeuner "HH:mm"
 */
export function staySlots(slots, stay, lunchLatest, rules) {
  const arrival = arrivalSlots(slots, stay.from, lunchLatest, rules);
  return departureSlots(arrival.slots, stay.to, arrival.skipped, rules);
}

/**
 * Étapes proposées hors de la plage du séjour (après une relecture par l'IA) :
 * départ vers l'étape avant l'arrivée, ou fin après le départ moins la marge.
 * Les étapes de l'utilisateur (personnelles, horaires choisis, terminées) ne
 * sont pas concernées.
 * @param {{ date: string, steps: object[] }} day
 * @param {object} trip
 * @returns {string[]} identifiants des étapes hors plage
 */
export function stepsOutsideStay(day, trip, rules) {
  const { from, to } = stayWindow(trip, day.date, rules);
  if (from === null && to === null) return [];
  return day.steps
    .filter((s) => !isFixed(s) && !isPersonal(s))
    .filter((s) => {
      const start = toMinutes(s.start);
      if (from !== null && start - (s.travelFromPreviousMin ?? 0) < from) return true;
      return to !== null && toMinutes(s.end) > to;
    })
    .map((s) => s.id);
}

