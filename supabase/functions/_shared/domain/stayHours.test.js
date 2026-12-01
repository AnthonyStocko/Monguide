import { describe, expect, it } from 'vitest';
import { RULES } from './config/rules.js';
import { MIN_SLOT_MIN, arrivalSlots, departureSlots, isStayTime, stayHoursErrors, staySlots, stayWindow, stepsOutsideStay } from './stayHours.js';
import { toMinutes } from './time.js';

const SLOTS = { departure: '09:00', culture: '10:00', lunch: '12:30', outdoor: '14:30', relax: '17:30', dinner: '19:30' };
const trip = (patch = {}) => ({ startDate: '2026-12-10', endDate: '2026-12-12', ...patch });

describe('isStayTime', () => {
  it('accepte une heure "HH:mm", refuse le reste', () => {
    expect(isStayTime('00:00')).toBe(true);
    expect(isStayTime('23:45')).toBe(true);
    for (const v of ['', '24:00', '9:30', '12:60', '12h30', null, undefined, 930]) expect(isStayTime(v)).toBe(false);
  });
});

describe('stayHoursErrors', () => {
  it('heures facultatives : aucune erreur sans heure', () => {
    expect(stayHoursErrors(trip({ arrivalTime: '', departureTime: '' }))).toEqual({});
    expect(stayHoursErrors(trip())).toEqual({});
  });

  it('heure mal formée : timeInvalid', () => {
    expect(stayHoursErrors(trip({ arrivalTime: '25:00' }))).toEqual({ arrivalTime: 'timeInvalid' });
    expect(stayHoursErrors(trip({ departureTime: 'midi' }))).toEqual({ departureTime: 'timeInvalid' });
  });

  it('séjour d’un seul jour : le départ doit suivre l’arrivée', () => {
    const oneDay = { startDate: '2026-12-10', endDate: '2026-12-10' };
    expect(stayHoursErrors({ ...oneDay, arrivalTime: '10:00', departureTime: '18:00' })).toEqual({});
    expect(stayHoursErrors({ ...oneDay, arrivalTime: '10:00', departureTime: '10:00' })).toEqual({ departureTime: 'departureBeforeArrival' });
    expect(stayHoursErrors({ ...oneDay, arrivalTime: '18:00', departureTime: '09:00' })).toEqual({ departureTime: 'departureBeforeArrival' });
    // Une seule heure : rien à comparer.
    expect(stayHoursErrors({ ...oneDay, arrivalTime: '18:00' })).toEqual({});
  });

  it('séjour de plusieurs jours : départ plus tôt que l’arrivée accepté (jours différents)', () => {
    expect(stayHoursErrors(trip({ arrivalTime: '18:00', departureTime: '09:00' }))).toEqual({});
  });
});

describe('stayWindow', () => {
  it('sans heure : journées complètes', () => {
    for (const date of ['2026-12-10', '2026-12-11', '2026-12-12']) expect(stayWindow(trip(), date, RULES)).toEqual({ from: null, to: null });
  });

  it('arrivée le premier jour, départ moins la marge le dernier jour, rien entre les deux', () => {
    const t = trip({ arrivalTime: '14:00', departureTime: '17:00' });
    expect(stayWindow(t, '2026-12-10', RULES)).toEqual({ from: toMinutes('14:00'), to: null });
    expect(stayWindow(t, '2026-12-11', RULES)).toEqual({ from: null, to: null });
    expect(stayWindow(t, '2026-12-12', RULES)).toEqual({ from: null, to: toMinutes('17:00') - RULES.trip.departureMarginMin });
  });

  it('séjour d’un jour : les deux limites le même jour', () => {
    const t = { startDate: '2026-12-10', endDate: '2026-12-10', arrivalTime: '09:30', departureTime: '18:00' };
    expect(stayWindow(t, '2026-12-10', RULES)).toEqual({ from: toMinutes('09:30'), to: toMinutes('18:00') - RULES.trip.departureMarginMin });
  });

  it('départ très tôt : plage vide, jamais négative', () => {
    expect(stayWindow(trip({ departureTime: '00:30' }), '2026-12-12', RULES).to).toBe(0);
  });

  it('heure invalide ignorée (journée complète)', () => {
    expect(stayWindow(trip({ arrivalTime: '99:99' }), '2026-12-10', RULES)).toEqual({ from: null, to: null });
  });
});

describe('arrivalSlots', () => {
  const at = (hhmm) => toMinutes(hhmm);
  const margin = RULES.trip.arrivalMarginMin;

  it('sans heure d’arrivée : gabarit inchangé', () => {
    const r = arrivalSlots(SLOTS, null, '14:00', RULES);
    expect(r.slots).toBe(SLOTS);
    expect([...r.skipped]).toEqual([]);
  });

  it('arrivée tôt (08:00) : rien ne change', () => {
    const r = arrivalSlots(SLOTS, at('08:00'), '14:00', RULES);
    expect(r.slots).toEqual(SLOTS);
    expect([...r.skipped]).toEqual([]);
  });

  it('arrivée à 10:00 : matinée décalée après la marge, le reste inchangé', () => {
    const r = arrivalSlots(SLOTS, at('10:00'), '14:00', RULES);
    expect(r.slots.culture).toBe('10:30');
    expect(r.slots.lunch).toBe('12:30');
    expect([...r.skipped]).toEqual([]);
  });

  it(`matinée retirée s’il reste moins de ${MIN_SLOT_MIN} min avant le déjeuner ; déjeuner décalé dans sa plage`, () => {
    const r = arrivalSlots(SLOTS, at('12:30'), '14:00', RULES);
    expect(r.skipped.has('culture')).toBe(true);
    expect(toMinutes(r.slots.lunch)).toBe(at('12:30') + margin);
    expect(r.skipped.has('lunch')).toBe(false);
  });

  it('arrivée à 15:00 : ni matinée ni déjeuner ; après-midi, soirée et dîner gardés', () => {
    const r = arrivalSlots(SLOTS, at('15:00'), '14:00', RULES);
    expect([...r.skipped].sort()).toEqual(['culture', 'lunch']);
    expect(toMinutes(r.slots.outdoor)).toBe(at('15:00') + margin);
    expect(r.slots.relax).toBe('17:30');
    expect(r.slots.dinner).toBe('19:30');
  });

  it('arrivée à 19:00 : seul le dîner reste, décalé au besoin', () => {
    const r = arrivalSlots(SLOTS, at('19:00'), '14:00', RULES);
    expect([...r.skipped].sort()).toEqual(['culture', 'lunch', 'outdoor', 'relax']);
    expect(toMinutes(r.slots.dinner)).toBe(Math.max(at('19:30'), at('19:00') + margin));
  });
});

describe('departureSlots', () => {
  const at = (hhmm) => toMinutes(hhmm);

  it('sans heure de départ : gabarit inchangé', () => {
    const r = departureSlots(SLOTS, null, new Set(), RULES);
    expect(r.slots).toBe(SLOTS);
    expect([...r.skipped]).toEqual([]);
  });

  it('départ tard (activités jusqu’à 22:00) : rien ne change', () => {
    const r = departureSlots(SLOTS, at('22:00'), new Set(), RULES);
    expect(r.slots).toEqual(SLOTS);
    expect([...r.skipped]).toEqual([]);
  });

  it('activités jusqu’à 17:30 : visite du soir avancée, dîner retiré', () => {
    const r = departureSlots(SLOTS, at('17:30'), new Set(), RULES);
    expect(r.slots.relax).toBe('16:30');
    expect(r.slots.outdoor).toBe('14:30');
    expect([...r.skipped]).toEqual(['dinner']);
  });

  it('activités jusqu’à 13:00 : déjeuner retiré (durée minimale), après-midi avancé avant la limite, soirée retirée', () => {
    const r = departureSlots(SLOTS, at('13:00'), new Set(), RULES);
    expect(r.slots.culture).toBe('10:00');
    expect(r.slots.outdoor).toBe('12:00');
    expect([...r.skipped].sort()).toEqual(['dinner', 'lunch', 'relax']);
  });

  it('jamais avancé avant le premier créneau du gabarit : activités jusqu’à 11:00, matinée seule ; jusqu’à 10:30, plus rien', () => {
    const r = departureSlots(SLOTS, at('11:00'), new Set(), RULES);
    expect(r.slots.culture).toBe('10:00');
    expect([...r.skipped].sort()).toEqual(['dinner', 'lunch', 'outdoor', 'relax']);
    expect([...departureSlots(SLOTS, at('10:30'), new Set(), RULES).skipped].sort()).toEqual(['culture', 'dinner', 'lunch', 'outdoor', 'relax']);
    expect([...departureSlots(SLOTS, at('06:00'), new Set(), RULES).skipped].sort()).toEqual(['culture', 'dinner', 'lunch', 'outdoor', 'relax']);
  });

  it('créneaux déjà retirés à l’arrivée : laissés de côté', () => {
    const r = departureSlots(SLOTS, at('22:00'), new Set(['culture']), RULES);
    expect([...r.skipped]).toEqual(['culture']);
  });

  it('séjour d’un jour : arrivée puis départ (staySlots)', () => {
    const r = staySlots(SLOTS, { from: at('13:00'), to: at('17:00') }, '14:00', RULES);
    expect([...r.skipped].sort()).toEqual(['culture', 'dinner']);
    expect(r.slots.lunch).toBe('13:30');
    // Après le déjeuner décalé (durée conseillée), puis visite du soir avancée avant la limite.
    expect(r.slots.outdoor).toBe('14:45');
    expect(r.slots.relax).toBe('16:00');
  });
});

describe('stepsOutsideStay', () => {
  const step = (id, start, end, extra = {}) => ({ id, type: 'culture', start, end, status: 'planned', customTime: false, locked: false, badges: [], ...extra });
  const t = trip({ arrivalTime: '14:00', departureTime: '16:00' });

  it('jour d’arrivée : départ vers l’étape (trajet compris) avant l’arrivée', () => {
    const day = { date: '2026-12-10', steps: [step('a', '14:10', '15:00', { travelFromPreviousMin: 15 }), step('b', '15:20', '16:00', { travelFromPreviousMin: 5 })] };
    expect(stepsOutsideStay(day, t, RULES)).toEqual(['a']);
    day.steps[0].travelFromPreviousMin = 10;
    expect(stepsOutsideStay(day, t, RULES)).toEqual([]);
  });

  it('jour de départ : étape finie après le départ moins la marge', () => {
    const day = { date: '2026-12-12', steps: [step('a', '10:00', '12:00'), step('b', '14:00', '15:30')] };
    expect(stepsOutsideStay(day, t, RULES)).toEqual(['b']);
  });

  it('étapes de l’utilisateur (personnelle, horaire choisi, terminée) jamais concernées', () => {
    const day = {
      date: '2026-12-10',
      steps: [step('p', '09:00', '10:00', { type: 'personal', locked: true }), step('c', '09:00', '10:00', { customTime: true }), step('d', '10:00', '11:00', { status: 'done' })]
    };
    expect(stepsOutsideStay(day, t, RULES)).toEqual([]);
  });

  it('jour du milieu ou séjour sans heure : rien', () => {
    expect(stepsOutsideStay({ date: '2026-12-11', steps: [step('a', '06:00', '23:00')] }, t, RULES)).toEqual([]);
    expect(stepsOutsideStay({ date: '2026-12-10', steps: [step('a', '06:00', '23:00')] }, trip(), RULES)).toEqual([]);
  });
});
