import { describe, expect, it } from 'vitest';
import { RULES } from './config/rules.js';
import { destinationPoint } from './geo.js';
import { generateTrip } from './generateTrip.js';
import { toMinutes } from './time.js';

/**
 * Heures d'arrivée et de départ (Trip.arrivalTime, Trip.departureTime,
 * stayHours.js) : rien avant l'arrivée le premier jour, tout fini avant le
 * départ moins la marge le dernier jour ; sans heure, journées complètes.
 */

const CENTER = { lat: 45.9865, lon: 4.7266 };
let seq = 0;
const makeId = () => `s-${(seq += 1)}`;

function place(id, category, km, bearing, extra = {}) {
  return {
    id,
    name: `${category} ${id}`,
    category,
    ...destinationPoint(CENTER, km, bearing),
    source: 'test',
    certified: category === 'museum' || category === 'monument',
    indoor: category === 'museum' || category === 'restaurant' ? true : category === 'monument' ? null : false,
    ...extra
  };
}

/** Lieux ouverts toute la journée autour du centre. */
function places(n = 8) {
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const b = i * (360 / n);
    out.push(place(`museum-${i}`, 'museum', 0.5 + i * 0.3, b, { openingHours: 'Mo-Su 09:00-19:00' }));
    out.push(place(`monument-${i}`, 'monument', 0.7 + i * 0.3, b + 20));
    out.push(place(`park-${i}`, 'park', 0.9 + i * 0.4, b + 40));
    out.push(place(`view-${i}`, 'viewpoint', 1.1 + i * 0.4, b + 60));
    out.push(place(`resto-${i}`, 'restaurant', 0.4 + i * 0.2, b + 100, { food: { regional: i % 2 === 0, openingHours: 'Mo-Su 11:30-23:00' } }));
  }
  return out;
}

const LODGING = { id: 'hotel', name: 'Hôtel', address: '1 rue du Test', ...destinationPoint(CENTER, 0.3, 200) };

function trip(patch = {}) {
  return {
    schemaVersion: 3,
    id: 'stay',
    title: 'Villefranche-sur-Saône',
    createdAt: 'x',
    updatedAt: 'x',
    deleted: false,
    destination: { name: 'Villefranche-sur-Saône', countryCode: 'FR', ...CENTER, radiusKm: 10 },
    timezone: 'Europe/Paris',
    currency: 'EUR',
    startDate: '2026-10-06',
    endDate: '2026-10-08',
    travelers: 2,
    mode: 'walk',
    profile: 'balanced',
    pace: 'balanced',
    lunch: 'restaurant',
    dinner: 'restaurant',
    prefs: { vegetarian: false, wheelchair: false },
    lodgings: [{ ...LODGING, nights: ['2026-10-06', '2026-10-07'] }],
    days: [],
    candidates: [],
    ...patch
  };
}

const run = (patch = {}) => generateTrip({ trip: trip(patch), places: places(), makeId }, RULES).trip;
const min = (hhmm) => toMinutes(hhmm);
const types = (day) => day.steps.map((s) => s.type);
const placeIds = (t) => t.days.flatMap((d) => d.steps.filter((s) => s.place).map((s) => s.place.id));

/** Aucune étape ne part de l'hébergement (ou de l'étape d'avant) avant l'arrivée. */
const expectAfterArrival = (day, arrival) => {
  for (const s of day.steps) expect(min(s.start) - (s.travelFromPreviousMin ?? 0), `${s.type} ${s.start}`).toBeGreaterThanOrEqual(min(arrival));
};
/** Toutes les étapes finies au plus tard au départ moins la marge. */
const expectBeforeDeparture = (day, departure) => {
  for (const s of day.steps) expect(min(s.end), `${s.type} ${s.end}`).toBeLessThanOrEqual(min(departure) - RULES.trip.departureMarginMin);
};

describe('generateTrip : heures d’arrivée et de départ', () => {
  it('sans heure : journées complètes (matinée, déjeuner et dîner les premier et dernier jours)', () => {
    const t = run();
    for (const day of [t.days[0], t.days[2]]) {
      expect(min(day.steps[0].start)).toBeLessThan(min('12:00'));
      expect(types(day)).toContain('lunch');
      expect(types(day)).toContain('dinner');
    }
    expect(t.arrivalTime).toBeUndefined();
    expect(t.departureTime).toBeUndefined();
  });

  it('heures conservées dans le séjour généré', () => {
    const t = run({ arrivalTime: '14:00', departureTime: '16:00' });
    expect(t.arrivalTime).toBe('14:00');
    expect(t.departureTime).toBe('16:00');
  });

  it('arrivée à 14:00 : aucune activité avant, ni matinée ni déjeuner ; après-midi et dîner proposés', () => {
    const t = run({ arrivalTime: '14:00' });
    const first = t.days[0];
    expectAfterArrival(first, '14:00');
    expect(types(first)).not.toContain('lunch');
    expect(types(first)).toContain('dinner');
    expect(first.steps.filter((s) => s.place && s.type !== 'dinner').length).toBeGreaterThanOrEqual(2);
    expect(min(first.departure.time)).toBeGreaterThanOrEqual(min('14:00'));
    // Les autres jours ne changent pas de forme.
    expect(min(t.days[1].steps[0].start)).toBeLessThan(min('12:00'));
    expect(types(t.days[1])).toContain('lunch');
  });

  it('arrivée à 10:30 : matinée gardée, décalée après l’arrivée et sa marge', () => {
    const first = run({ arrivalTime: '10:30' }).days[0];
    expectAfterArrival(first, '10:30');
    expect(min(first.steps[0].start)).toBeGreaterThanOrEqual(min('10:30') + RULES.trip.arrivalMarginMin);
    expect(min(first.steps[0].start)).toBeLessThan(min('12:00'));
    expect(types(first)).toContain('lunch');
  });

  it('arrivée à 12:00 : déjeuner gardé (pas de visite avant), activités ensuite', () => {
    const first = run({ arrivalTime: '12:00' }).days[0];
    expectAfterArrival(first, '12:00');
    expect(first.steps[0].type).toBe('lunch');
  });

  it('départ à 15:00 : tout est fini une marge avant, sans dîner', () => {
    const last = run({ departureTime: '15:00' }).days[2];
    expectBeforeDeparture(last, '15:00');
    expect(types(last)).not.toContain('dinner');
    expect(last.steps.some((s) => s.place)).toBe(true);
  });

  it('départ à 22:30 : journée complète, dîner compris (fini avant la marge)', () => {
    const last = run({ departureTime: '22:30' }).days[2];
    expectBeforeDeparture(last, '22:30');
    expect(types(last)).toContain('dinner');
  });

  it('séjour d’un jour de 10:00 à 16:00 : tout entre l’arrivée et le départ moins la marge', () => {
    for (const mode of ['walk', 'transit', 'bike', 'car']) {
      const t = run({ startDate: '2026-10-06', endDate: '2026-10-06', lodgings: [], arrivalTime: '10:00', departureTime: '16:00', mode, fuelType: mode === 'car' ? 'diesel' : undefined });
      expect(t.days).toHaveLength(1);
      expectAfterArrival(t.days[0], '10:00');
      expectBeforeDeparture(t.days[0], '16:00');
      expect(t.days[0].steps.some((s) => s.place)).toBe(true);
    }
  });

  it('respecte les heures dans tous les modes, avec un hébergement', () => {
    for (const mode of ['walk', 'transit', 'bike', 'car']) {
      const t = run({ arrivalTime: '15:15', departureTime: '13:45', mode, fuelType: mode === 'car' ? 'diesel' : undefined });
      expectAfterArrival(t.days[0], '15:15');
      expectBeforeDeparture(t.days[2], '13:45');
      // Aucun chevauchement, aucun lieu répété.
      for (const d of t.days) {
        d.steps.forEach((s, i) => {
          const next = d.steps[i + 1];
          if (next) expect(min(next.start)).toBeGreaterThanOrEqual(min(s.end) + (next.travelFromPreviousMin ?? 0));
        });
      }
      const ids = placeIds(t);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('arrivée tard le soir et départ tôt le matin : premier et dernier jours vides, sans erreur', () => {
    const t = run({ arrivalTime: '23:00', departureTime: '07:00' });
    expect(t.days[0].steps).toEqual([]);
    expect(t.days[2].steps).toEqual([]);
    expect(t.days[1].steps.some((s) => s.place)).toBe(true);
  });

  it('lieux non utilisés le premier jour : disponibles pour la suite du séjour (réserve comprise)', () => {
    const full = run();
    const late = run({ arrivalTime: '23:00', departureTime: '07:00' });
    expect(placeIds(late).length).toBeLessThan(placeIds(full).length);
    // Aucun lieu « pris » sans être placé : tout lieu non placé reste dans la réserve si elle a la place.
    const used = new Set(placeIds(late));
    const firstDayPlaces = full.days[0].steps.filter((s) => s.place).map((s) => s.place.id);
    for (const id of firstDayPlaces) expect(used.has(id) || late.candidates.some((p) => p.id === id)).toBe(true);
  });

  it('pluie le jour du départ : les visites en extérieur restent remplacées par des lieux couverts (arbitrage météo)', () => {
    const rainy = (date) => ({
      date,
      available: true,
      hours: Array.from({ length: 24 }, (_, h) => ({ hour: `${String(h).padStart(2, '0')}:00`, precipitationProbability: 90, temperature: 12, weatherCode: 61 }))
    });
    const weatherDays = ['2026-10-06', '2026-10-07', '2026-10-08'].map(rainy);
    const t = generateTrip({ trip: trip({ departureTime: '16:00' }), places: places(), weatherDays, makeId }, RULES).trip;
    const last = t.days[2];
    expectBeforeDeparture(last, '16:00');
    expect(last.steps.some((s) => s.badges.includes('weather_adapted'))).toBe(true);
  });
});
