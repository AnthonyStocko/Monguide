import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isFallback, photonToAddress, photonToResult, reverseAddress, reverseCity, searchAddresses, searchCities } from './geocoding.js';

const feature = (props, coords = [4.726611, 45.9864749]) => ({
  type: 'Feature',
  properties: { type: 'city', countrycode: 'FR', country: 'France', county: 'Rhône', state: 'Auvergne-Rhône-Alpes', ...props },
  geometry: { type: 'Point', coordinates: coords }
});

describe('photonToResult', () => {
  it('normalise une commune française', () => {
    expect(photonToResult(feature({ name: 'Villefranche-sur-Saône' }))).toEqual({
      name: 'Villefranche-sur-Saône',
      region: 'Rhône',
      country: 'France',
      countryCode: 'FR',
      lat: 45.9864749,
      lon: 4.726611
    });
  });

  it("garde les communes de tous les pays (le filtrage est fait par l'application)", () => {
    expect(photonToResult(feature({ name: 'Istanbul', countrycode: 'tr', country: 'Turquie' }))).toMatchObject({ countryCode: 'TR' });
  });

  it("écarte un résultat qui n'est pas une commune, sans nom ou sans pays", () => {
    expect(photonToResult(feature({ name: 'X', countrycode: undefined }))).toBeNull();
    expect(photonToResult(feature({ name: 'Rue de la Paix', type: 'street' }))).toBeNull();
    expect(photonToResult(feature({ name: undefined }))).toBeNull();
    expect(photonToResult({})).toBeNull();
  });
});

describe('searchCities / reverseCity', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const respond = (features) => fetchMock.mockResolvedValue(new Response(JSON.stringify({ features })));

  it('interroge Photon (villes uniquement, langue) et limite, filtre et dédoublonne', async () => {
    respond([
      feature({ name: 'Villefranche-sur-Saône' }),
      feature({ name: 'Villefranche-sur-Saône' }),
      feature({ name: 'Rue Villefranche', type: 'street' }),
      feature({ name: 'Villefranche-de-Rouergue', county: 'Aveyron' })
    ]);
    const results = await searchCities('Villefranche', 'fr', 10);
    expect(results.map((r) => r.name)).toEqual(['Villefranche-sur-Saône', 'Villefranche-de-Rouergue']);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://photon.komoot.io/api/');
    expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'Villefranche', limit: '20', lang: 'fr', layer: 'city' });
  });

  it('utilise la recherche inverse de Photon', async () => {
    respond([feature({ name: 'Villefranche-sur-Saône' })]);
    const results = await reverseCity({ lat: 45.99, lon: 4.72 }, 'en');
    expect(results).toHaveLength(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.pathname).toBe('/reverse');
    expect(url.searchParams.get('lang')).toBe('en');
    expect(url.searchParams.get('layer')).toBe('city');
  });
});

describe('adresses', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const house = (props, coords = [6.1241586, 45.900347]) => ({
    properties: { type: 'house', countrycode: 'FR', housenumber: '12', street: 'Rue Royale', postcode: '74000', city: 'Annecy', ...props },
    geometry: { coordinates: coords }
  });

  it('formate une adresse et garde le nom d\'un lieu', () => {
    expect(photonToAddress(house({}))).toEqual({ address: '12 Rue Royale, 74000 Annecy', countryCode: 'FR', lat: 45.900347, lon: 6.1241586 });
    expect(photonToAddress(house({ name: 'Hôtel du Parc' }))).toMatchObject({ name: 'Hôtel du Parc', address: '12 Rue Royale, 74000 Annecy' });
    expect(photonToAddress({ properties: { type: 'street', name: 'Rue Royale', city: 'Annecy', countrycode: 'fr' }, geometry: { coordinates: [6.12, 45.9] } })).toEqual({
      address: 'Rue Royale, Annecy',
      countryCode: 'FR',
      lat: 45.9,
      lon: 6.12
    });
    expect(photonToAddress({ properties: { countrycode: 'FR' }, geometry: { coordinates: [1, 2] } })).toBeNull();
  });

  it('cherche maisons et rues, près de la destination', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ features: [house({}), house({})] })));
    const results = await searchAddresses('12 rue Royale', 'fr', 5, { lat: 45.9, lon: 6.1 });
    expect(results).toHaveLength(1);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.searchParams.getAll('layer')).toEqual(['house', 'street']);
    expect(url.searchParams.get('lat')).toBe('45.9');
  });

  it('trouve l\'adresse d\'une position', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ features: [house({})] })));
    expect(await reverseAddress({ lat: 45.9, lon: 6.12 }, 'fr')).toHaveLength(1);
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/reverse');
  });
});

describe('secours IGN quand Photon est indisponible', () => {
  let fetchMock;
  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const caen = {
    type: 'Feature',
    properties: { type: 'municipality', name: 'Caen', city: 'Caen', postcode: '14000', context: '14, Calvados, Normandie' },
    geometry: { type: 'Point', coordinates: [-0.363, 49.181] }
  };
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status });

  /** Réponses par hôte appelé (Photon, Open-Meteo, IGN) : une réponse neuve à chaque appel. */
  const route = (byHost) =>
    fetchMock.mockImplementation(async (url) => {
      const host = new URL(url).host;
      const key = Object.keys(byHost).find((k) => host.includes(k));
      if (!key) throw new Error(`hôte inattendu : ${host}`);
      return byHost[key]();
    });
  const om = (name, extra = {}) => ({
    name,
    latitude: 50.85045,
    longitude: 4.34878,
    feature_code: 'PPLC',
    country_code: 'BE',
    country: 'Belgique',
    admin1: 'Bruxelles-Capitale',
    admin2: 'Bruxelles-Capitale',
    timezone: 'Europe/Brussels',
    ...extra
  });
  const calledHosts = () => fetchMock.mock.calls.map(([url]) => new URL(url).host);

  it('Photon refuse (403) : les communes viennent de l\'IGN, marquées comme secours', async () => {
    route({ photon: () => json({}, 403), 'open-meteo': () => json({ generationtime_ms: 0.1 }), geopf: () => json({ features: [caen] }) });
    const results = await searchCities('caen', 'fr', 10);
    expect(results).toEqual([{ name: 'Caen', region: 'Calvados', country: 'France', countryCode: 'FR', lat: 49.181, lon: -0.363 }]);
    expect(isFallback(results)).toBe(true);
    const ign = new URL(fetchMock.mock.calls.find(([url]) => url.includes('geopf'))[0]);
    expect(ign.origin + ign.pathname).toBe('https://data.geopf.fr/geocodage/search');
    expect(ign.searchParams.get('type')).toBe('municipality');
  });

  it('Photon refuse (403) : « Bruxelles » est proposée (secours Open-Meteo, hors de France)', async () => {
    // Bug : le secours IGN ne couvre que la France, aucune suggestion pour Bruxelles.
    route({ photon: () => json({}, 403), 'open-meteo': () => json({ results: [om('Bruxelles')] }), geopf: () => json({ features: [] }) });
    const results = await searchCities('Bruxelles', 'fr', 10);
    expect(results).toEqual([{ name: 'Bruxelles', region: 'Bruxelles-Capitale', country: 'Belgique', countryCode: 'BE', lat: 50.85045, lon: 4.34878 }]);
    expect(isFallback(results)).toBe(true);
    const url = new URL(fetchMock.mock.calls.find(([u]) => u.includes('open-meteo'))[0]);
    expect(url.origin + url.pathname).toBe('https://geocoding-api.open-meteo.com/v1/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({ name: 'Bruxelles', count: '20', language: 'fr', format: 'json' });
  });

  it('variantes multilingues : « Brussel » est transmis tel quel et donne Bruxelles (en anglais : Brussels)', async () => {
    route({ photon: () => json({}, 403), 'open-meteo': () => json({ results: [om('Brussels', { country: 'Belgium', admin2: 'Brussels Capital' })] }), geopf: () => json({ features: [] }) });
    const results = await searchCities('Brussel', 'en', 10);
    expect(results.map((r) => [r.name, r.country, r.countryCode])).toEqual([['Brussels', 'Belgium', 'BE']]);
    const url = new URL(fetchMock.mock.calls.find(([u]) => u.includes('open-meteo'))[0]);
    expect(url.searchParams.get('name')).toBe('Brussel');
    expect(url.searchParams.get('language')).toBe('en');
  });

  it('Open-Meteo et IGN ensemble : résultats alternés, doublons retirés, limite respectée', async () => {
    const annecyOm = om('Annecy', { latitude: 45.9, longitude: 6.12, feature_code: 'PPLA2', country_code: 'FR', country: 'France', admin1: 'Auvergne-Rhône-Alpes', admin2: 'Haute-Savoie' });
    const annecyUs = om('Annecy', { latitude: 40, longitude: -75, feature_code: 'PPL', country_code: 'US', country: 'États-Unis', admin1: 'Pennsylvanie', admin2: undefined });
    const ign = (name, context) => ({ properties: { type: 'municipality', name, city: name, context }, geometry: { coordinates: [6.1, 45.9] } });
    route({
      photon: () => json({}, 429),
      'open-meteo': () => json({ results: [annecyOm, annecyUs] }),
      geopf: () => json({ features: [ign('Annecy', '74, Haute-Savoie, Auvergne-Rhône-Alpes'), ign('Annecy-le-Vieux', '74, Haute-Savoie, Auvergne-Rhône-Alpes')] })
    });
    const results = await searchCities('Annecy', 'fr', 2);
    expect(results.map((r) => `${r.name}|${r.region}|${r.countryCode}`)).toEqual(['Annecy|Haute-Savoie|FR', 'Annecy|Pennsylvanie|US']);
  });

  it('Open-Meteo indisponible : l\'IGN suffit (et inversement)', async () => {
    route({ photon: () => json({}, 403), 'open-meteo': () => json({}, 429), geopf: () => json({ features: [caen] }) });
    expect((await searchCities('caen', 'fr', 10)).map((r) => r.name)).toEqual(['Caen']);

    route({ photon: () => json({}, 403), 'open-meteo': () => json({ results: [om('Bruxelles')] }), geopf: () => json({}, 403) });
    expect((await searchCities('Bruxelles', 'fr', 10)).map((r) => r.name)).toEqual(['Bruxelles']);
  });

  it('Photon répond : pas de secours', async () => {
    fetchMock.mockResolvedValue(json({ features: [] }));
    const results = await searchCities('caen', 'fr', 10);
    expect(isFallback(results)).toBe(false);
    expect(calledHosts()).toEqual(['photon.komoot.io']);
  });

  it('Photon, Open-Meteo et l\'IGN indisponibles : 502 external_unavailable', async () => {
    fetchMock.mockResolvedValue(json({}, 403));
    await expect(searchCities('caen', 'fr', 10)).rejects.toMatchObject({ status: 502, code: 'external_unavailable', source: 'ign' });
  });

  it('recherche inverse de commune et adresses par l\'IGN', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 429)).mockResolvedValueOnce(json({ features: [caen] }));
    expect(await reverseCity({ lat: 49.18, lon: -0.36 }, 'en')).toHaveLength(1);
    expect(new URL(fetchMock.mock.calls[1][0]).pathname).toBe('/geocodage/reverse');

    const house = { properties: { type: 'housenumber', name: '12 Rue Royale', housenumber: '12', street: 'Rue Royale', postcode: '74000', city: 'Annecy' }, geometry: { coordinates: [6.12, 45.9] } };
    fetchMock.mockResolvedValueOnce(json({}, 403)).mockResolvedValueOnce(json({ features: [house, house] }));
    const addresses = await searchAddresses('12 rue Royale', 'fr', 5, { lat: 45.9, lon: 6.1 });
    expect(addresses).toEqual([{ address: '12 Rue Royale, 74000 Annecy', countryCode: 'FR', lat: 45.9, lon: 6.12 }]);
    expect(new URL(fetchMock.mock.calls[3][0]).searchParams.get('lat')).toBe('45.9');

    fetchMock.mockResolvedValueOnce(json({}, 403)).mockResolvedValueOnce(json({ features: [house] }));
    expect(await reverseAddress({ lat: 45.9, lon: 6.12 }, 'fr')).toHaveLength(1);
  });
});
