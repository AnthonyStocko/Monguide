import { describe, expect, it } from 'vitest';
import { RULES } from './config/rules.js';
import { destinationPoint } from './geo.js';
import { alternativesFor, customPlaceError, REPLACE_FILTERS, replaceStepPlace, replaceStepWithCustomPlace, usedPlaceIds } from './replaceStep.js';

const HOME = { lat: 45.99, lon: 4.72 };
const p = (id, category, km, extra = {}) => ({ id, name: id, category, ...destinationPoint(HOME, km, 45), indoor: category === 'museum' || category === 'restaurant', certified: false, ...extra });

function trip() {
  return {
    mode: 'walk',
    lunch: 'both',
    lodgings: [],
    days: [
      {
        date: '2026-10-06',
        steps: [
          { id: 's1', type: 'culture', place: p('museum-used', 'museum', 0.2), start: '10:00', end: '11:30', badges: [] },
          { id: 's2', type: 'lunch', place: p('resto-used', 'restaurant', 0.3), start: '12:30', end: '13:45', badges: ['hours_unconfirmed'] },
          { id: 's3', type: 'outdoor', place: p('park-used', 'park', 0.5), start: '14:30', end: '16:00', badges: [] }
        ]
      }
    ],
    candidates: [p('museum-far', 'museum', 5), p('museum-near', 'museum', 0.4), p('monument-mid', 'monument', 1), p('museum-3', 'museum', 3), p('resto-2', 'restaurant', 0.4), p('market-1', 'market', 2), p('park-2', 'park', 1)]
  };
}

describe('alternativesFor', () => {
  it('propose les 3 meilleurs candidats du créneau, les plus proches d\'abord, jamais un lieu utilisé', () => {
    expect(alternativesFor(trip(), 0, 0).map((x) => x.id)).toEqual(['museum-near', 'monument-mid', 'museum-3']);
  });

  it('pause déjeuner en mode "Les deux" : propose d\'abord l\'autre type', () => {
    expect(alternativesFor(trip(), 0, 1).map((x) => x.id)).toEqual(['market-1', 'resto-2']);
  });

  it('ajoute les lieux supplémentaires du serveur ("Plus de choix") sans doublon', () => {
    const extra = [p('museum-new', 'museum', 0.25), p('museum-near', 'museum', 0.4), p('museum-used', 'museum', 0.2)];
    expect(alternativesFor(trip(), 0, 0, { extraPlaces: extra, limit: 5 }).map((x) => x.id)).toEqual(['museum-new', 'museum-near', 'monument-mid', 'museum-3', 'museum-far']);
  });

  it('filtre "all" : lieux de toutes les catégories, les plus proches d\'abord, jamais un lieu utilisé', () => {
    expect(alternativesFor(trip(), 0, 0, { filter: 'all', limit: 10 }).map((x) => x.id)).toEqual(['museum-near', 'resto-2', 'monument-mid', 'park-2', 'market-1', 'museum-3', 'museum-far']);
  });

  it('filtre par type : seulement ses catégories, même hors du créneau et du profil', () => {
    // Visite de 10h00 : restaurants et parcs proposés sur demande.
    expect(alternativesFor(trip(), 0, 0, { filter: 'restaurant' }).map((x) => x.id)).toEqual(['resto-2']);
    expect(alternativesFor(trip(), 0, 0, { filter: 'nature' }).map((x) => x.id)).toEqual(['park-2']);
    // Déjeuner : des musées aussi, sans l'ordre « autre type d'abord » des suggestions.
    expect(alternativesFor(trip(), 0, 1, { filter: 'museum', limit: 5 }).map((x) => x.id)).toEqual(['museum-near', 'museum-3', 'museum-far']);
    // Profil « certifié » : les suggestions excluent les lieux non labellisés, pas le choix libre.
    const certified = { ...trip(), profile: 'certified' };
    expect(alternativesFor(certified, 0, 0)).toEqual([]);
    expect(alternativesFor(certified, 0, 0, { filter: 'museum' }).map((x) => x.id)).toEqual(['museum-near', 'museum-3', 'museum-far']);
  });

  it('étape sans lieu (soirée libre) : toutes les catégories proposées', () => {
    const t = trip();
    t.days[0].steps.push({ id: 's4', type: 'dinner', start: '19:30', end: '21:00', badges: ['free_time'] });
    expect(alternativesFor(t, 0, 3).map((x) => x.id)).toEqual(['resto-2']);
    expect(alternativesFor(t, 0, 3, { filter: 'all', limit: 2 }).map((x) => x.id)).toEqual(['museum-near', 'resto-2']);
  });

  it('filtres proposés : suggestions, tous, puis chaque type sauf l\'étape personnelle ; filtre inconnu refusé', () => {
    expect(REPLACE_FILTERS).toEqual(['suggested', 'all', 'restaurant', 'museum', 'monument', 'nature', 'viewpoint', 'market', 'small_heritage']);
    expect(() => alternativesFor(trip(), 0, 0, { filter: 'personal' })).toThrow(RangeError);
  });
});

describe('replaceStepPlace', () => {
  it('échange le lieu, remet l\'ancien dans la réserve et recalcule les trajets', () => {
    const t = trip();
    const next = replaceStepPlace(t, 0, 1, t.candidates.find((c) => c.id === 'market-1'), RULES);
    expect(next.days[0].steps[1]).toMatchObject({ place: { id: 'market-1' }, indoor: false, badges: [] });
    expect(next.candidates.map((c) => c.id)).toContain('resto-used');
    expect(next.candidates.map((c) => c.id)).not.toContain('market-1');
    expect(usedPlaceIds(next).has('market-1')).toBe(true);
    expect(next.days[0].steps[1].travelFromPreviousMin).toBeGreaterThan(0);
    expect(t.days[0].steps[1].place.id).toBe('resto-used'); // séjour d'origine intact
  });
});

describe('replaceStepPlace : lieu d\'une autre catégorie', () => {
  it('un musée à la place du déjeuner : l\'étape devient une visite', () => {
    const t = trip();
    const next = replaceStepPlace(t, 0, 1, t.candidates.find((c) => c.id === 'museum-near'), RULES);
    expect(next.days[0].steps[1]).toMatchObject({ id: 's2', type: 'culture', start: '12:30', end: '13:45', place: { id: 'museum-near' }, indoor: true, badges: [] });
    expect(next.candidates.map((c) => c.id)).toContain('resto-used');
  });

  it('un restaurant à la place d\'une visite de 10h00 : déjeuner ; un parc à la place d\'une visite : extérieur', () => {
    const t = trip();
    expect(replaceStepPlace(t, 0, 0, t.candidates.find((c) => c.id === 'resto-2'), RULES).days[0].steps[0].type).toBe('lunch');
    expect(replaceStepPlace(t, 0, 0, t.candidates.find((c) => c.id === 'park-2'), RULES).days[0].steps[0].type).toBe('outdoor');
  });

  it('lieu qui convient au créneau : type inchangé (marché au déjeuner, monument en visite)', () => {
    const t = trip();
    expect(replaceStepPlace(t, 0, 1, t.candidates.find((c) => c.id === 'market-1'), RULES).days[0].steps[1].type).toBe('lunch');
    expect(replaceStepPlace(t, 0, 0, t.candidates.find((c) => c.id === 'monument-mid'), RULES).days[0].steps[0].type).toBe('culture');
  });
});

describe('replaceStepWithCustomPlace', () => {
  const location = { address: '12 rue Nationale, Villefranche', ...destinationPoint(HOME, 0.6, 45) };

  it('lieu saisi avec une adresse : étape personnelle au même horaire, ancien lieu remis dans la réserve', () => {
    const t = trip();
    const next = replaceStepWithCustomPlace(t, 0, 0, { name: '  Atelier de poterie  ', location }, RULES);
    const s = next.days[0].steps[0];
    expect(s).toMatchObject({ id: 's1', type: 'personal', category: 'personal', source: 'user', title: 'Atelier de poterie', start: '10:00', end: '11:30', status: 'planned', customTime: true, locked: true, badges: [] });
    expect(s.place).toMatchObject({ id: 'user:s1', name: 'Atelier de poterie', address: location.address, category: 'personal', source: 'user' });
    expect(next.candidates.map((c) => c.id)).toContain('museum-used');
    expect(next.candidates).toHaveLength(t.candidates.length + 1); // aucun lieu de la réserve consommé
    expect(next.days[0].steps[1].travelFromPreviousMin).toBeGreaterThan(0);
    expect(t.days[0].steps[0].place.id).toBe('museum-used'); // séjour d'origine intact
  });

  it('lieu saisi sans adresse : étape personnelle sans lieu (trajet inconnu)', () => {
    const next = replaceStepWithCustomPlace(trip(), 0, 2, { name: 'Pique-nique chez Marie' }, RULES);
    const s = next.days[0].steps[2];
    expect(s.place).toBeUndefined();
    expect(s).toMatchObject({ type: 'personal', title: 'Pique-nique chez Marie', indoor: false });
    expect(usedPlaceIds(next).has('park-used')).toBe(false);
    expect(next.candidates.map((c) => c.id)).toContain('park-used');
  });

  it('garde le statut et les conflits de l\'étape', () => {
    const t = trip();
    t.days[0].steps[0] = { ...t.days[0].steps[0], status: 'done', completedAt: '11:20', conflicts: ['s2'] };
    expect(replaceStepWithCustomPlace(t, 0, 0, { name: 'Expo' }, RULES).days[0].steps[0]).toMatchObject({ status: 'done', completedAt: '11:20', conflicts: ['s2'] });
  });

  it('nom vide ou trop long : refusé', () => {
    expect(customPlaceError('   ', RULES)).toBe('required');
    expect(customPlaceError('x'.repeat(RULES.personalStep.titleMaxLength + 1), RULES)).toBe('tooLong');
    expect(customPlaceError('Atelier', RULES)).toBeNull();
    expect(() => replaceStepWithCustomPlace(trip(), 0, 0, { name: '' }, RULES)).toThrow(RangeError);
  });
});
