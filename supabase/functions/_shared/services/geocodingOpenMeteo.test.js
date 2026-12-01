import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openMeteoSearchCities, openMeteoToResult } from './geocodingOpenMeteo.js';

const place = (extra = {}) => ({
  name: 'Liège',
  latitude: 50.63373,
  longitude: 5.56749,
  feature_code: 'PPL',
  country_code: 'BE',
  country: 'Belgique',
  admin1: 'Wallonie',
  admin2: 'Liège',
  ...extra
});

describe('openMeteoToResult', () => {
  it('normalise une commune belge (département ou province, sinon région)', () => {
    expect(openMeteoToResult(place())).toEqual({ name: 'Liège', region: 'Liège', country: 'Belgique', countryCode: 'BE', lat: 50.63373, lon: 5.56749 });
    expect(openMeteoToResult(place({ admin2: undefined }))).toMatchObject({ region: 'Wallonie' });
    expect(openMeteoToResult(place({ admin1: undefined, admin2: undefined }))).not.toHaveProperty('region');
  });

  it('garde capitales, chefs-lieux et villages ; code pays en majuscules, nom du pays par défaut', () => {
    for (const code of ['PPL', 'PPLC', 'PPLA', 'PPLA2', 'PPLA4', 'PPLL', 'PPLS']) expect(openMeteoToResult(place({ feature_code: code }))).not.toBeNull();
    expect(openMeteoToResult(place({ country_code: 'be', country: undefined }))).toMatchObject({ countryCode: 'BE', country: 'BE' });
  });

  it('écarte quartiers, lieux disparus, aéroports, sommets, pays et résultats incomplets', () => {
    for (const code of ['PPLX', 'PPLH', 'PPLQ', 'PPLW', 'PPLCH', 'AIRP', 'MT', 'PCLI', undefined]) expect(openMeteoToResult(place({ feature_code: code }))).toBeNull();
    expect(openMeteoToResult(place({ name: '' }))).toBeNull();
    expect(openMeteoToResult(place({ country_code: undefined }))).toBeNull();
    expect(openMeteoToResult(place({ latitude: undefined }))).toBeNull();
    expect(openMeteoToResult(null)).toBeNull();
  });
});

describe('openMeteoSearchCities', () => {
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

  const respond = (body, status = 200) => fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }));

  it('interroge Open-Meteo dans la langue demandée, filtre et limite', async () => {
    respond({ results: [place(), place({ name: 'Liège Airport', feature_code: 'AIRP' }), place({ name: 'Le Liège', country_code: 'FR', country: 'France', admin2: 'Indre-et-Loire' })] });
    const results = await openMeteoSearchCities('Liege', 'fr', 1);
    expect(results.map((r) => r.name)).toEqual(['Liège']);
    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe('https://geocoding-api.open-meteo.com/v1/search');
    expect(Object.fromEntries(url.searchParams)).toEqual({ name: 'Liege', count: '2', language: 'fr', format: 'json' });
  });

  it('aucun résultat : liste vide (champ "results" absent)', async () => {
    respond({ generationtime_ms: 0.05 });
    expect(await openMeteoSearchCities('zzqqxx', 'fr', 10)).toEqual([]);
  });

  it('Open-Meteo indisponible : ExternalError (source open-meteo)', async () => {
    respond({}, 429);
    await expect(openMeteoSearchCities('Liege', 'fr', 10)).rejects.toMatchObject({ status: 502, code: 'external_unavailable', source: 'open-meteo' });
  });
});
