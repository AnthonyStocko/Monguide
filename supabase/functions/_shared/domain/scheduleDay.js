import { scheduleLimits, stepDurations } from './activity.js';
import { adviseDeparture } from './departure.js';
import { fromMinutes, toMinutes } from './time.js';
import { routeKm, travelMinutes } from './travel.js';

/**
 * Horaires d'une journée, étapes dans l'ordre. Pour chaque étape :
 *  - début = heure du gabarit, ou plus tard si l'étape précédente et le
 *    trajet ne le permettent pas ;
 *  - fin = début + durée conseillée, raccourcie (jamais sous la durée
 *    minimale) pour ne pas empiéter sur le trajet vers l'étape suivante ;
 *  - l'étape suivante commence au plus tôt à fin + trajet : aucun
 *    chevauchement.
 * Une étape sans lieu (temps libre) n'a pas de trajet. Une étape marquée
 * follow (coup d'œil, visite insérée par la génération) commence dès la fin
 * de la précédente plus le trajet, et n'écourte pas celle-ci. targetMin
 * (facultatif) remplace la durée conseillée (compactDay.js).
 * Plage du séjour (stayHours.js, facultative) : notBefore, la première étape
 * commence au plus tôt à cette heure plus le trajet depuis l'hébergement
 * (jour d'arrivée) ; notAfter, une étape qui finirait après est raccourcie
 * jusqu'à cette heure (jamais sous sa durée minimale), sinon abandonnée
 * (jour de départ).
 *
 * @param {{ slotStart: string, place?: object, badges: string[], [k: string]: any }[]} steps étapes avec leur heure de gabarit
 * @param {{ from: { lat: number, lon: number } | null, to: { lat: number, lon: number } | null, mode: string, notBefore?: number | null, notAfter?: number | null }} ctx
 *   from : hébergement de départ ; to : hébergement d'arrivée ; notBefore, notAfter : minutes depuis minuit
 * @returns {{ steps: object[], departure?: { time: string, travelMin: number }, returnTravelMin?: number, legsKm: number[] }}
 */
export function scheduleDay(steps, { from, to, mode, notBefore = null, notAfter = null }, rules) {
  const travels = [];
  const legsKm = [];
  let prev = from;
  for (const step of steps) {
    if (step.place && prev) {
      travels.push(travelMinutes(prev, step.place, mode, rules));
      legsKm.push(routeKm(prev, step.place, rules));
    } else travels.push(0);
    if (step.place) prev = step.place;
  }

  const out = [];
  let previousEnd = null;
  steps.forEach((step, i) => {
    // Étape insérée (follow : coup d'œil, visite en plus) : juste après la précédente, sans heure de gabarit.
    const template = step.follow && previousEnd !== null ? previousEnd + travels[i] : toMinutes(step.slotStart);
    let start = previousEnd === null ? template : Math.max(template, previousEnd + travels[i]);
    // Jour d'arrivée : rien avant l'arrivée, trajet vers la première étape compris.
    if (previousEnd === null && notBefore !== null) start = Math.max(start, notBefore + travels[i]);
    const { recommendedMin, minimumMin } = stepDurations(step, rules);
    // targetMin : durée choisie par la compaction (visite allongée, temps libre), sinon la durée conseillée.
    let end = start + (step.targetMin ?? recommendedMin);
    // Suivie d'une étape insérée : jamais raccourcie pour elle.
    if (i + 1 < steps.length && !steps[i + 1].follow) {
      const limit = toMinutes(steps[i + 1].slotStart) - travels[i + 1];
      if (end > limit) end = Math.max(start + minimumMin, limit);
    }
    // Étape commençant trop tard (rules.schedule.latestStart de son type) : abandonnée.
    if (start > toMinutes(scheduleLimits(step, rules).latestStart)) return;
    // Jour de départ : finie avant notAfter, raccourcie au besoin (durée minimale), sinon abandonnée.
    if (notAfter !== null && end > notAfter) {
      if (notAfter - start < minimumMin) return;
      end = notAfter;
    }
    const { slotStart: _slot, follow: _follow, targetMin: _target, ...rest } = step;
    const scheduled = { ...rest, start: fromMinutes(start), end: fromMinutes(end) };
    if (previousEnd !== null || from) scheduled.travelFromPreviousMin = travels[i];
    out.push(scheduled);
    previousEnd = end;
  });

  const result = { steps: out, legsKm };
  const departure = adviseDeparture(out, from, mode, rules);
  // Journée commençant par un temps libre le jour d'arrivée : départ conseillé jamais avant l'arrivée.
  if (departure && notBefore !== null && toMinutes(departure.time) < notBefore) departure.time = fromMinutes(notBefore);
  if (departure) result.departure = departure;
  const last = [...out].reverse().find((s) => s.place);
  if (to && last) {
    result.returnTravelMin = travelMinutes(last.place, to, mode, rules);
    legsKm.push(routeKm(last.place, to, rules));
  }
  return result;
}
