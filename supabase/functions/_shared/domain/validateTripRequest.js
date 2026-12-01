import { countryInfo } from './config/countries.js';
import { daysBetween, isValidDate, isValidTimeZone } from './dates.js';
import { DINNER_OPTIONS, FUEL_TYPES, LUNCH_OPTIONS, PACES, PROFILES, TRAVEL_MODES } from './model.js';
import { isStayTime, stayHoursErrors } from './stayHours.js';
import { tripNights } from './tripDraft.js';
import { validateWishes } from './wishes.js';

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isPoint = (p) => p && isNumber(p.lat) && isNumber(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180;

/**
 * Vérifie une demande de génération (séjour issu du formulaire). Renvoie la
 * liste des champs invalides (vide si la demande est valide).
 * @param {any} trip
 * @returns {string[]}
 */
export function validateTripRequest(trip, rules) {
  if (!trip || typeof trip !== 'object') return ['tripRequest'];
  const errors = [];
  const d = trip.destination;
  if (!d || typeof d.name !== 'string' || !d.name.trim() || !isPoint(d)) errors.push('destination');
  else {
    if (!countryInfo(d.countryCode)) errors.push('destination.countryCode');
    if (!rules.trip.radiusOptionsKm.includes(d.radiusKm)) errors.push('destination.radiusKm');
  }
  if (!isValidTimeZone(trip.timezone)) errors.push('timezone');
  if (!isValidDate(trip.startDate)) errors.push('startDate');
  if (!isValidDate(trip.endDate)) errors.push('endDate');
  else if (isValidDate(trip.startDate)) {
    const days = daysBetween(trip.startDate, trip.endDate) + 1;
    if (days < 1 || days > rules.trip.maxDays) errors.push('endDate');
  }
  // Heures d'arrivée et de départ facultatives ("HH:mm") ; séjour d'un jour : départ après l'arrivée.
  const hourOk = (v) => v === undefined || isStayTime(v);
  if (!hourOk(trip.arrivalTime)) errors.push('arrivalTime');
  if (!hourOk(trip.departureTime) || stayHoursErrors(trip).departureTime) errors.push('departureTime');
  if (!Number.isInteger(trip.travelers) || trip.travelers < 1 || trip.travelers > rules.trip.maxTravelers) errors.push('travelers');
  if (!TRAVEL_MODES.includes(trip.mode)) errors.push('mode');
  if (trip.mode === 'car' && !FUEL_TYPES.includes(trip.fuelType)) errors.push('fuelType');
  if (trip.fuelConsumption !== undefined && (!isNumber(trip.fuelConsumption) || trip.fuelConsumption <= 0 || trip.fuelConsumption > 30)) errors.push('fuelConsumption');
  if (!PROFILES.includes(trip.profile)) errors.push('profile');
  // Rythme facultatif : absent (application antérieure) = équilibré.
  if (trip.pace !== undefined && !PACES.includes(trip.pace)) errors.push('pace');
  if (!LUNCH_OPTIONS.includes(trip.lunch)) errors.push('lunch');
  // Dîner facultatif : absent dans la demande d'une application antérieure (aucun dîner généré).
  if (trip.dinner !== undefined && !DINNER_OPTIONS.includes(trip.dinner)) errors.push('dinner');
  if (!trip.prefs || typeof trip.prefs.vegetarian !== 'boolean' || typeof trip.prefs.wheelchair !== 'boolean') errors.push('prefs');
  // Paramètres facultatifs : « Vos envies » (texte, longueur vérifiée après nettoyage).
  if (trip.params !== undefined) {
    const p = trip.params;
    if (!p || typeof p !== 'object' || Array.isArray(p)) errors.push('params');
    else if (p.wishes !== undefined && (typeof p.wishes !== 'string' || validateWishes(p.wishes, rules))) errors.push('params.wishes');
  }
  if (!Array.isArray(trip.lodgings)) errors.push('lodgings');
  else if (isValidDate(trip.startDate) && isValidDate(trip.endDate)) {
    const nights = new Set(tripNights(trip.startDate, trip.endDate));
    const seen = new Set();
    for (const l of trip.lodgings) {
      const ok = l && typeof l.id === 'string' && typeof l.address === 'string' && isPoint(l) && Array.isArray(l.nights) && l.nights.every((n) => nights.has(n) && !seen.has(n));
      if (!ok) {
        errors.push('lodgings');
        break;
      }
      l.nights.forEach((n) => seen.add(n));
    }
  }
  return errors;
}
