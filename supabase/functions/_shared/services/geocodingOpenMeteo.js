import { fetchExternalJson } from '../http.js';

/**
 * Géocodage d'Open-Meteo (données GeoNames, sans clé), TOUS les pays : noms
 * dans la langue demandée et variantes multilingues (« Brussel », « Brussels »
 * et « Bruxelles » donnent tous Bruxelles), recherche approchée à partir de
 * 3 caractères, sans accents (« Liege » donne Liège).
 *
 * Utilisé en SECOURS de Photon pour les communes (services/geocoding.js) :
 * l'instance publique de Photon refuse les requêtes venant des serveurs
 * Supabase (403), et le secours IGN ne couvre que la France. Les résultats
 * ont le même format que ceux de Photon. Pas de recherche inverse.
 */
const OPEN_METEO_GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';

const SOURCE = 'open-meteo';

/**
 * Codes GeoNames des lieux habités gardés : villes, villages, chefs-lieux et
 * capitales. Écartés : quartiers (PPLX), lieux abandonnés, détruits ou
 * historiques (PPLQ, PPLW, PPLH, PPLCH), et tout ce qui n'est pas un lieu
 * habité (aéroports, sommets, pays…).
 */
const CITY_CODE = /^PPL(A[2-5]?|C|G|L|S|F|R)?$/;

/**
 * Convertit un résultat Open-Meteo au format GeocodeResult (sans timezone,
 * ajouté par la fonction geocode) ; null s'il ne s'agit pas d'une commune.
 * @param {Record<string, any>} r
 */
export function openMeteoToResult(r) {
  const lat = r?.latitude;
  const lon = r?.longitude;
  if (!CITY_CODE.test(r?.feature_code ?? '') || typeof r.name !== 'string' || !r.name || typeof r.country_code !== 'string') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const countryCode = r.country_code.toUpperCase();
  const result = { name: r.name, country: typeof r.country === 'string' && r.country ? r.country : countryCode, countryCode, lat, lon };
  // Même choix que pour Photon (county ?? state) : département ou province, sinon région.
  const region = r.admin2 || r.admin1;
  return typeof region === 'string' && region ? { ...result, region } : result;
}

/**
 * @param {string} q texte saisi (3 caractères au moins)
 * @param {string} lang 'fr' ou 'en'
 * @param {number} maxResults
 */
export async function openMeteoSearchCities(q, lang, maxResults) {
  // On demande plus de résultats que nécessaire : certains sont filtrés
  // (quartiers, aéroports, sommets…).
  const params = new URLSearchParams({ name: q, count: String(maxResults * 2), language: lang, format: 'json' });
  const json = await fetchExternalJson(`${OPEN_METEO_GEOCODING_URL}?${params}`, { source: SOURCE });
  // Aucun résultat : Open-Meteo omet le champ "results".
  const results = Array.isArray(json?.results) ? json.results : [];
  return results.map(openMeteoToResult).filter(Boolean).slice(0, maxResults);
}
