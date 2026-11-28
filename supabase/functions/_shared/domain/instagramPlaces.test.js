import { describe, expect, it } from 'vitest';
import { findInstagramPost, normalizeName, parseInstagramPlaces, postMatchesPlace } from './instagramPlaces.js';

const post = (over = {}) => ({ url: 'https://www.instagram.com/p/AAA111/', name: 'Mont-Saint-Michel', city: 'Le Mont-Saint-Michel', ...over });

describe('normalizeName', () => {
  it('ignore accents, majuscules, articles et tirets', () => {
    expect(normalizeName('Église Saint-Étienne')).toBe('eglise saint etienne');
    expect(normalizeName('LE Mont-Saint-Michel')).toBe('mont saint michel');
    expect(normalizeName("L'Abbaye de la Sainte-Trinité")).toBe('abbaye sainte trinite');
    expect(normalizeName('Cœur  de Lyon')).toBe('coeur lyon');
  });
  it('renvoie une chaîne vide pour une valeur inexploitable', () => {
    expect(normalizeName(undefined)).toBe('');
    expect(normalizeName('Le La')).toBe('');
  });
});

describe('postMatchesPlace', () => {
  const place = { id: 'osm:node/1', name: 'Le Mont Saint-Michel', lat: 48.636, lon: -1.511 };

  it('relie par nom normalisé et ville de la destination', () => {
    expect(postMatchesPlace(place, post(), 'le mont-saint-michel')).toBe(true);
    expect(postMatchesPlace({ name: 'MONT SAINT MICHEL' }, post(), 'Le Mont-Saint-Michel')).toBe(true);
  });
  it('refuse un nom identique dans une autre ville (homonyme)', () => {
    expect(postMatchesPlace(place, post(), 'Rennes')).toBe(false);
  });
  it('refuse un nom identique sans ville ni coordonnées pour confirmer', () => {
    expect(postMatchesPlace(place, post({ city: undefined }), 'Le Mont-Saint-Michel')).toBe(false);
  });
  it('avec des coordonnées, compare la distance plutôt que la ville', () => {
    const near = post({ lat: 48.637, lon: -1.51, city: 'Autre' });
    const far = post({ lat: 45.76, lon: 4.83 });
    expect(postMatchesPlace(place, near, 'Rennes')).toBe(true);
    expect(postMatchesPlace(place, far, 'Le Mont-Saint-Michel')).toBe(false);
  });
  it('un nom différent ne correspond jamais', () => {
    expect(postMatchesPlace({ ...place, name: 'Abbaye de Jumièges' }, post(), 'Le Mont-Saint-Michel')).toBe(false);
  });
  it('un identifiant commun suffit, même si les noms diffèrent', () => {
    expect(postMatchesPlace(place, post({ name: 'Autre nom', city: undefined, placeId: 'osm:node/1' }))).toBe(true);
    expect(postMatchesPlace({ id: 'merimee:PA1', name: 'X', wikidata: 'Q42' }, post({ name: 'Y', placeId: 'Q42' }))).toBe(true);
    expect(postMatchesPlace({ id: 'wikidata:Q42', name: 'X' }, post({ name: 'Y', placeId: 'wikidata:Q42' }))).toBe(true);
    expect(postMatchesPlace(place, post({ name: 'Autre nom', placeId: 'osm:node/2' }), 'Le Mont-Saint-Michel')).toBe(false);
  });
});

describe('findInstagramPost', () => {
  const place = { id: 'osm:node/1', name: 'Mont Saint-Michel' };
  it('renvoie le post le plus récent quand plusieurs correspondent', () => {
    const posts = [
      post({ url: 'https://www.instagram.com/p/OLD/', postedAt: '2026-10-01T10:00:00Z' }),
      post({ url: 'https://www.instagram.com/p/NEW/', postedAt: '2026-11-20T10:00:00Z' }),
      post({ url: 'https://www.instagram.com/p/MID/', postedAt: '2026-11-01T10:00:00Z' }),
      post({ url: 'https://www.instagram.com/p/UNDATED/' })
    ];
    expect(findInstagramPost(place, posts, 'Le Mont-Saint-Michel')).toBe('https://www.instagram.com/p/NEW/');
  });
  it('renvoie null sans correspondance, sans liste ou sans lieu', () => {
    expect(findInstagramPost(place, [], 'Le Mont-Saint-Michel')).toBeNull();
    expect(findInstagramPost(place, undefined)).toBeNull();
    expect(findInstagramPost(null, [post()])).toBeNull();
  });
});

describe('parseInstagramPlaces', () => {
  it('garde les posts valides et nettoie les champs', () => {
    const out = parseInstagramPlaces({ places: [{ ...post(), account: 'ot_mont', lat: 48.6, lon: -1.5, postedAt: '2026-11-20T10:00:00Z', secret: 'x' }] });
    expect(out).toEqual([{ url: 'https://www.instagram.com/p/AAA111/', name: 'Mont-Saint-Michel', city: 'Le Mont-Saint-Michel', account: 'ot_mont', lat: 48.6, lon: -1.5, postedAt: '2026-11-20T10:00:00Z' }]);
  });
  it("ignore une adresse qui n'est pas un post Instagram (javascript:, autre site, http)", () => {
    const bad = ['javascript:alert(1)', 'https://evil.example/p/AAA/', 'http://www.instagram.com/p/AAA/', 'https://instagram.com.evil.example/p/AAA/', 'https://www.instagram.com/ot_mont/'];
    expect(parseInstagramPlaces({ places: bad.map((url) => post({ url })) })).toEqual([]);
  });
  it('ne lève jamais d\'erreur sur une réponse inattendue', () => {
    for (const raw of [null, undefined, 'x', 42, {}, { places: 'x' }, { places: [null, 1, {}] }]) expect(parseInstagramPlaces(raw)).toEqual([]);
  });
  it('ignore des coordonnées invalides', () => {
    const [entry] = parseInstagramPlaces({ places: [post({ lat: 999, lon: 1 })] });
    expect(entry.lat).toBeUndefined();
  });
});

describe('cas de l\'aquarium de La Rochelle', () => {
  const aquarium = { id: 'osm:node/42', name: 'Aquarium de La Rochelle', lat: 46.1475, lon: -1.1707 };
  const rochelle = (over = {}) => ({ url: 'https://www.instagram.com/p/AQUA1/', name: 'Aquarium La Rochelle', city: 'La Rochelle', ...over });
  it('relie le post par nom normalisé et ville de la destination', () => {
    expect(findInstagramPost(aquarium, [rochelle()], 'La Rochelle')).toBe('https://www.instagram.com/p/AQUA1/');
  });
  it('relie le post par coordonnées, même sans ville', () => {
    expect(findInstagramPost(aquarium, [rochelle({ city: undefined, lat: 46.15, lon: -1.17 })], 'La Rochelle')).toBe('https://www.instagram.com/p/AQUA1/');
  });
  it('ne relie rien si l\'agent n\'enregistre ni ville, ni coordonnées, ni identifiant', () => {
    expect(findInstagramPost(aquarium, [rochelle({ city: undefined })], 'La Rochelle')).toBeNull();
  });
});

describe('format de la route /lieux-commentes de l\'agent', () => {
  // Réponse documentée dans le README de mon-guide-agent-instagram (PR #47).
  const agent = (over = {}, lieu = {}) => ({
    ig_media_id: '17900000000000000',
    permalink: 'https://www.instagram.com/p/AQUA1/',
    publie_le: '2026-11-20T10:00:00.000Z',
    username: 'aquarium_la_rochelle',
    statut: 'postee',
    lieu: { nom: 'Aquarium de La Rochelle', monguide_id: null, wikidata_id: null, latitude: 46.1472, longitude: -1.1706, ville: 'La Rochelle', ...lieu },
    ...over,
  });
  const aquarium = { id: 'osm:node/42', name: 'Aquarium de La Rochelle', lat: 46.1475, lon: -1.1707 };

  it('lit { posts } avec le lieu imbriqué', () => {
    expect(parseInstagramPlaces({ genere_le: '2026-11-28T09:00:00.000Z', total: 1, posts: [agent()] })).toEqual([{
      url: 'https://www.instagram.com/p/AQUA1/', name: 'Aquarium de La Rochelle', account: 'aquarium_la_rochelle',
      city: 'La Rochelle', postedAt: '2026-11-20T10:00:00.000Z', lat: 46.1472, lon: -1.1706,
    }]);
  });
  it('ignore les commentaires seulement proposés', () => {
    expect(parseInstagramPlaces({ posts: [agent({ statut: 'proposee' }), agent({ statut: 'ecartee' })] })).toEqual([]);
  });
  it('ignore un post sans nom de lieu', () => {
    expect(parseInstagramPlaces({ posts: [agent({}, { nom: null })] })).toEqual([]);
  });
  it('relie l\'aquarium par coordonnées', () => {
    expect(findInstagramPost(aquarium, parseInstagramPlaces({ posts: [agent()] }), 'La Rochelle')).toBe('https://www.instagram.com/p/AQUA1/');
  });
  it('relie par identifiant Mon guide ou Wikidata, même avec un autre nom', () => {
    const parId = parseInstagramPlaces({ posts: [agent({}, { nom: 'Autre', latitude: null, longitude: null, ville: null, monguide_id: 'osm:node/42' })] });
    expect(findInstagramPost(aquarium, parId, 'La Rochelle')).toBe('https://www.instagram.com/p/AQUA1/');
    const parWikidata = parseInstagramPlaces({ posts: [agent({}, { nom: 'Autre', latitude: null, longitude: null, ville: null, monguide_id: 'poi-1', wikidata_id: 'Q2859330' })] });
    expect(findInstagramPost({ ...aquarium, wikidata: 'Q2859330' }, parWikidata, 'La Rochelle')).toBe('https://www.instagram.com/p/AQUA1/');
    expect(findInstagramPost(aquarium, parWikidata, 'Paris')).toBeNull();
  });
});
