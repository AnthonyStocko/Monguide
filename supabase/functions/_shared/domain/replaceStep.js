import { isMarket } from './activity.js';
import { ACTIVITY_TYPE_IDS, ACTIVITY_TYPES, activityTypeOfCategory, stepTypeFor } from './config/activityTypes.js';
import { recomputeTravel } from './dayEdits.js';
import { distanceKm } from './geo.js';
import { makePersonalStep, validatePersonalStep } from './personalStep.js';
import { fitsStepType } from './stepTiming.js';

/**
 * Remplacement d'une étape par un autre lieu, sans réseau à partir de la
 * réserve trip.candidates (ou de lieux supplémentaires fournis par le
 * serveur, bouton "Plus de choix"), de n'importe quel type, ou par un lieu
 * saisi librement par l'utilisateur (replaceStepWithCustomPlace).
 */

/**
 * Filtres de la liste de remplacement, dans l'ordre d'affichage :
 *  - suggested : lieux qui conviennent au créneau et au profil (fitsStepType) ;
 *  - all : tous les lieux, toutes catégories confondues ;
 *  - un type proposé (config/activityTypes.js, sauf "personal") : ses catégories seulement.
 */
export const REPLACE_FILTERS = Object.freeze(['suggested', 'all', ...ACTIVITY_TYPE_IDS.filter((id) => id !== 'personal')]);

/** Le lieu correspond-il au filtre de la liste de remplacement ? */
function matchesFilter(place, filter, step, profile) {
  if (filter === 'suggested') return fitsStepType(place, step.type, profile);
  if (filter === 'all') return place.category !== 'personal';
  if (!REPLACE_FILTERS.includes(filter)) throw new RangeError(`Filtre de remplacement inconnu : ${filter}`);
  return ACTIVITY_TYPES[filter].categories.includes(place.category);
}

/** Identifiants des lieux déjà utilisés dans le séjour. */
export function usedPlaceIds(trip) {
  return new Set(trip.days.flatMap((d) => d.steps.filter((s) => s.place).map((s) => s.place.id)));
}


/**
 * Meilleures alternatives pour une étape : lieux non utilisés correspondant
 * au filtre (par défaut "suggested" : lieux convenant au créneau, dîner :
 * restaurants), les plus proches des étapes voisines d'abord. Pour la pause
 * déjeuner en mode "Les deux", l'autre type (restaurant ou marché) est
 * toujours proposé en premier parmi les suggestions.
 * @param {import('./model.js').Trip} trip
 * @param {number} dayIndex
 * @param {number} stepIndex
 * @param {{ limit?: number, extraPlaces?: object[], filter?: string }} [options] filter : un des REPLACE_FILTERS
 * @returns {object[]}
 */
export function alternativesFor(trip, dayIndex, stepIndex, { limit = 3, extraPlaces = [], filter = 'suggested' } = {}) {
  const day = trip.days[dayIndex];
  const step = day.steps[stepIndex];
  const used = usedPlaceIds(trip);
  const neighbours = [day.steps[stepIndex - 1]?.place, step.place, day.steps[stepIndex + 1]?.place].filter(Boolean);
  const closeness = (p) => (neighbours.length ? neighbours.reduce((sum, n) => sum + distanceKm(n, p), 0) / neighbours.length : 0);
  const seen = new Set();
  const pool = [...trip.candidates, ...extraPlaces].filter((p) => {
    if (seen.has(p.id) || used.has(p.id) || !matchesFilter(p, filter, step, trip.profile)) return false;
    seen.add(p.id);
    return true;
  });
  const otherTypeFirst = filter === 'suggested' && step.type === 'lunch' && trip.lunch === 'both' && step.place;
  const isOtherType = (p) => (step.place.category === 'restaurant' ? isMarket(p) : p.category === 'restaurant');
  return pool
    .sort((a, b) => (otherTypeFirst ? Number(isOtherType(b)) - Number(isOtherType(a)) : 0) || closeness(a) - closeness(b))
    .slice(0, limit);
}

/**
 * Type d'étape après remplacement : inchangé si le nouveau lieu convient au
 * créneau, sinon celui d'un lieu de ce type ajouté à la même heure
 * (stepTypeFor, comme « + Ajouter une étape ») : un musée à la place d'un
 * déjeuner devient une visite, un restaurant à la place d'une visite un repas.
 */
function stepTypeAfter(step, place, rules) {
  if (fitsStepType(place, step.type)) return step.type;
  const type = activityTypeOfCategory(place.category);
  return type ? stepTypeFor(type, step.start, rules) : step.type;
}

/** Séjour où l'étape est remplacée par `next` : ancien lieu remis dans la réserve, `taken` en sort ; trajets recalculés. */
function withReplacedStep(trip, dayIndex, stepIndex, next, taken, rules) {
  const old = trip.days[dayIndex].steps[stepIndex].place;
  const days = trip.days.map((d, i) => {
    if (i !== dayIndex) return d;
    const steps = d.steps.map((s, j) => (j === stepIndex ? next : s));
    return recomputeTravel({ ...d, steps }, trip, rules);
  });
  const back = old && old.category !== 'personal' ? [old] : [];
  const candidates = [...trip.candidates.filter((c) => c.id !== taken?.id), ...back].slice(0, rules.places.maxCandidates);
  return { ...trip, days, candidates };
}

/**
 * Remplace le lieu d'une étape : l'ancien lieu retourne dans la réserve, le
 * nouveau en sort ; trajets de la journée recalculés. Le lieu peut être de
 * n'importe quelle catégorie : le type de l'étape suit alors le lieu
 * (stepTypeAfter).
 * @returns {import('./model.js').Trip} nouveau séjour
 */
export function replaceStepPlace(trip, dayIndex, stepIndex, place, rules) {
  const s = trip.days[dayIndex].steps[stepIndex];
  // Nouveau lieu : les badges de l'ancien (météo, horaires…) ne s'appliquent plus.
  const next = { ...s, type: stepTypeAfter(s, place, rules), place, indoor: place.indoor, badges: [] };
  return withReplacedStep(trip, dayIndex, stepIndex, next, place, rules);
}

/**
 * Remplace une étape par un lieu saisi librement (absent de la liste) :
 * l'étape devient une étape personnelle (personalStep.js) au même horaire et
 * avec le même identifiant, titrée du nom saisi, avec un lieu si une adresse
 * ou une position est donnée (sinon trajet inconnu). Comme toute étape
 * personnelle, elle devient un point fixe que l'application ne remplace plus
 * d'elle-même. L'ancien lieu retourne dans la réserve ; trajets recalculés.
 * @param {import('./model.js').Trip} trip
 * @param {number} dayIndex
 * @param {number} stepIndex
 * @param {{ name: string, location?: { address: string, lat: number, lon: number, name?: string } | null }} custom
 * @returns {import('./model.js').Trip} nouveau séjour
 */
export function replaceStepWithCustomPlace(trip, dayIndex, stepIndex, { name, location = null }, rules) {
  const s = trip.days[dayIndex].steps[stepIndex];
  const error = customPlaceError(name, rules);
  if (error) throw new RangeError(`Nom de lieu invalide : ${error}`);
  const personal = makePersonalStep({ id: s.id, title: name, note: s.note, start: s.start, end: s.end, indoor: s.indoor === true, location });
  // Même étape : son statut (terminée, passée) et ses conflits d'horaire restent valables.
  const next = {
    ...personal,
    status: s.status ?? 'planned',
    ...(s.completedAt ? { completedAt: s.completedAt } : {}),
    ...(s.conflicts?.length ? { conflicts: s.conflicts } : {})
  };
  return withReplacedStep(trip, dayIndex, stepIndex, next, null, rules);
}

/**
 * Erreur du nom saisi librement : "required" (vide), "tooLong" (plus de
 * rules.personalStep.titleMaxLength caractères), sinon null.
 * @param {string} name
 * @returns {'required' | 'tooLong' | null}
 */
export function customPlaceError(name, rules) {
  return /** @type {any} */ (validatePersonalStep({ title: name, start: '00:00', end: '00:01' }, rules).title ?? null);
}
