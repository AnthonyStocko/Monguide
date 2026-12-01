/**
 * Modèle de données de référence de Mon guide. Toutes les phases utilisent
 * exclusivement ces structures ; un champ nouveau est d'abord ajouté ici.
 * Heures "HH:mm" et dates "YYYY-MM-DD" : toujours dans le fuseau du séjour.
 */

/**
 * Version courante du schéma des séjours (voir migrations.js, phase 5).
 * 2 : dîner (Trip.dinner, étapes de type "dinner").
 * 3 : identifiant stable des journées (Day.id), pour les séjours partagés.
 */
export const SCHEMA_VERSION = 3;

/**
 * @typedef {object} PlaceFood Renseigné uniquement pour les restaurants.
 * @property {string[]} [cuisine] valeurs OSM "cuisine" (ex. ["regional", "pizza"])
 * @property {boolean} regional cuisine régionale (rules.places.regionalCuisines)
 * @property {string} [openingHours] syntaxe OSM opening_hours
 * @property {'yes' | 'limited' | 'no'} [wheelchair]
 * @property {boolean} [vegetarian] menu végétarien ou végétalien
 * @property {string} [phone]
 * @property {string} [website]
 */

/**
 * @typedef {object} ImageCredit
 * @property {string} [author] texte seul ; absent si inconnu (domaine public ou CC0 uniquement)
 * @property {string} license licence courte (ex. "CC BY-SA 4.0", "Public domain")
 * @property {string} [licenseUrl] absent pour le domaine public
 * @property {string} sourceUrl page du fichier sur Wikimedia Commons
 */

/**
 * @typedef {object} PlaceImage Photo Wikimedia Commons (fonction images, docs/api.md).
 * @property {string} thumbUrl miniature, toujours sur https://upload.wikimedia.org/
 * @property {number} width dimensions réelles du fichier, en pixels
 * @property {number} height
 * @property {ImageCredit} credit toujours affiché avec la photo
 */

/**
 * @typedef {object} Place Lieu normalisé, quelle que soit sa source.
 * @property {string} id identifiant stable préfixé par la source (ex. "merimee:PA00118092", "osm:node/123")
 * @property {string} name nom enregistré (lieu OSM : name tel quel, éventuellement bilingue) ; à l'écran,
 *   toujours passer par displayName (displayName.js)
 * @property {Record<string, string>} [names] variantes du nom par langue, seulement celles qui diffèrent de name
 *   (ex. { fr: "Grand-Place", nl: "Grote Markt" }). Champ facultatif, rétrocompatible, sans changement de
 *   schemaVersion : un séjour enregistré avant ce champ s'affiche avec name, sans migration.
 * @property {string} [nameLang] langue de name quand elle est connue (libellé Wikidata choisi, pays d'une seule
 *   langue) : displayName préfère alors names.en à un nom dans une langue que l'utilisateur ne lit pas. Champ
 *   facultatif, rétrocompatible.
 * @property {PlaceCategory} category
 * @property {number} lat
 * @property {number} lon
 * @property {string} source nom de la source (ex. "monuments", "museums", "osm")
 * @property {boolean} certified lieu labellisé par une source officielle
 * @property {Certification} [certification] code du label, traduit par l'application
 * @property {string} [wikidata] identifiant Wikidata (ex. "Q1234") : deux lieux de même identifiant sont un seul lieu
 * @property {boolean | null} indoor true intérieur, false extérieur, null inconnu (traité comme extérieur)
 * @property {string} [description]
 * @property {string} [url]
 * @property {PlaceFood} [food]
 * @property {boolean} [unnamed] lieu OSM sans nom, affiché sous un nom générique (« Point de vue »)
 * @property {number} [notoriety] notoriété 0-100 (scoring/notoriety.js), calculée à la collecte
 * @property {number} [sitelinks] articles Wikipédia de l'élément Wikidata, quand ils sont connus
 * @property {boolean} [notable] lieu connu (notoriété d'au moins rules.notoriety.notableScore) :
 *   accepté par le profil « équilibré » même sans label officiel
 * @property {'church' | 'square' | 'castle'} [kind] nature précise d'un monument (natures Wikidata), pour sa durée
 * @property {boolean} [nightSight] lieu à voir de nuit (illuminations, marché de Noël, passage couvert :
 *   config/nightSights.js), proposé après la tombée de la nuit
 * @property {{ type: 'christmas_market' | 'illuminations' | 'festival', startDate: string, endDate: string, durationMin: number }} [event]
 *   événement de saison (source "event", table seasonal_events, seasonalEvents.js). Champ facultatif, rétrocompatible.
 * @property {boolean} [mealCapable] marché ou food court où l'on peut déjeuner (OSM amenity=food_court, ou
 *   marché avec un tag cuisine) : seul ce type de marché remplace un déjeuner au restaurant
 * @property {boolean} [glance] « coup d'œil » : lieu vu en passant (statue, fontaine, façade), étape courte
 *   (rules.durations.glance). notoriety, sitelinks, notable et glance : champs facultatifs, rétrocompatibles,
 *   sans changement de schemaVersion.
 * @property {PlaceImage} [image] photo du lieu, ajoutée par l'application après la génération (fonction
 *   images). Champ facultatif, rétrocompatible, sans changement de schemaVersion : un séjour enregistré
 *   avant ce champ s'affiche avec une illustration, sans migration.
 */

/**
 * @typedef {'monument_historique' | 'musee_de_france' | 'protected_heritage' | 'referenced_museum'} Certification
 * France : Mérimée, Muséofile ; autres pays : Wikidata (ou OpenStreetMap en repli).
 */

/** @type {readonly Certification[]} */
export const CERTIFICATIONS = Object.freeze(['monument_historique', 'musee_de_france', 'protected_heritage', 'referenced_museum']);

/**
 * @typedef {'museum' | 'monument' | 'restaurant' | 'market' | 'farm' | 'park' | 'nature' | 'viewpoint' | 'small_heritage' | 'personal'} PlaceCategory
 * personal : lieu d'une étape personnelle (source "user"), jamais fourni par le serveur.
 */

/** @type {readonly PlaceCategory[]} */
export const PLACE_CATEGORIES = Object.freeze([
  'museum',
  'monument',
  'restaurant',
  'market',
  'farm',
  'park',
  'nature',
  'viewpoint',
  'small_heritage',
  'personal'
]);

/** Carburants possibles d'une voiture (Trip.fuelType), codes communs aux prix et aux facteurs CO2. */
export const FUEL_TYPES = Object.freeze(['sp95', 'sp98', 'e10', 'e85', 'diesel', 'lpg']);

/** Modes de déplacement sur place (Trip.mode). */
export const TRAVEL_MODES = Object.freeze(['walk', 'transit', 'bike', 'car']);

/** Profils d'exploration (Trip.profile). */
export const PROFILES = Object.freeze(['certified', 'balanced', 'explorer']);

/**
 * Rythme du séjour (Trip.pace) : tranquille (visites plus longues, temps libre
 * en fin d'après-midi), équilibré, soutenu (visites plus courtes). Champ
 * facultatif, rétrocompatible : absent = équilibré.
 */
export const PACES = Object.freeze(['relaxed', 'balanced', 'intense']);

/** Choix de la pause déjeuner (Trip.lunch). */
export const LUNCH_OPTIONS = Object.freeze(['market', 'restaurant', 'both']);

/**
 * Choix du dîner (Trip.dinner) : restaurant proposé, ou libre (aucune
 * proposition : créneau "Soirée libre").
 */
export const DINNER_OPTIONS = Object.freeze(['restaurant', 'free']);

/**
 * @typedef {object} Lodging
 * @property {string} id
 * @property {string} [name]
 * @property {string} address
 * @property {number} lat
 * @property {number} lon
 * @property {string[]} nights dates "YYYY-MM-DD"
 */

/**
 * @typedef {object} Step
 * @property {string} id uuid stable, conservé quand l'étape change d'horaire ou de journée
 * @property {'culture' | 'lunch' | 'outdoor' | 'relax' | 'dinner' | 'personal'} type
 *   dinner sans lieu : "Soirée libre" (dîner libre, ou aucun restaurant trouvé : badge free_time)
 * @property {string} start "HH:mm"
 * @property {string} end "HH:mm"
 * @property {Place} [place] étape personnelle : lieu facultatif (category "personal", source "user", champ address)
 * @property {string} [title] titre libre d'une étape personnelle (60 caractères au plus)
 * @property {string} [note]
 * @property {'personal'} [category] étape personnelle ajoutée par l'utilisateur
 * @property {'user'} [source] étape personnelle ajoutée par l'utilisateur
 * @property {boolean | null} indoor
 * @property {'planned' | 'done' | 'skipped'} status
 * @property {string} [completedAt] "HH:mm" (heure de la destination)
 * @property {boolean} customTime horaire choisi par l'utilisateur
 * @property {boolean} locked point fixe (étape personnelle) : jamais déplacé, remplacé ni permuté par l'application
 * @property {number} [travelFromPreviousMin]
 * @property {string[]} badges codes STEP_BADGES, traduits par l'application
 * @property {string[]} [conflicts] identifiants des étapes en conflit d'horaire ("Ajouter sans réorganiser"), jusqu'à correction
 * @property {string[]} [specialties] appellations locales (AOC/AOP) associées à une pause gourmande
 */

/** Statuts d'une étape : prévue, terminée, passée. */
export const STEP_STATUSES = Object.freeze(['planned', 'done', 'skipped']);

/**
 * Badges d'une étape : adaptée à la météo, horaires non confirmés, information
 * (végétarien, fauteuil) non renseignée, temps libre (aucun lieu trouvé),
 * incontournable (mustSee.js : jamais remplacé par l'arbitrage météo ni par
 * la relecture de l'IA), coup d'œil (lieu vu en passant, étape courte).
 */
export const STEP_BADGES = Object.freeze(['weather_adapted', 'hours_unconfirmed', 'info_missing', 'free_time', 'must_see', 'glance']);

/**
 * @typedef {object} Day
 * @property {string} id uuid stable (ne change jamais, même si la journée est réordonnée) : dayId() de
 *   stableId.js pour une journée générée ou migrée
 * @property {string} date "YYYY-MM-DD"
 * @property {string} [startLodgingId]
 * @property {string} [endLodgingId]
 * @property {{ time: string, travelMin: number }} [departure]
 * @property {number} [returnTravelMin]
 * @property {boolean} weatherAvailable
 * @property {Record<string, number>} [weather] heure "HH" -> probabilité de pluie en %
 * @property {string} [holiday]
 * @property {string} [sunset] "HH:mm", coucher du soleil à destination (domain/sun.js) : visites en extérieur
 *   avant, lieux couverts ou à voir de nuit après. Champ facultatif, rétrocompatible.
 * @property {Step[]} steps
 */

/**
 * @typedef {object} Trip
 * @property {number} schemaVersion
 * @property {string} id uuid
 * @property {string} title
 * @property {string} createdAt ISO
 * @property {string} updatedAt ISO
 * @property {boolean} deleted
 * @property {{ name: string, countryCode: string, lat: number, lon: number, radiusKm: number, wikidata?: string | null }} destination
 *   wikidata : identifiant de la ville (fonction images), null si introuvable ; absent tant qu'il n'a pas été cherché
 * @property {string} timezone IANA
 * @property {string} currency ISO 4217
 * @property {string} startDate
 * @property {string} endDate
 * @property {string} [arrivalTime] "HH:mm", heure d'arrivée le premier jour : rien n'est proposé avant (stayHours.js).
 *   Champ facultatif, rétrocompatible, sans changement de schemaVersion : absent = journée complète.
 * @property {string} [departureTime] "HH:mm", heure de départ le dernier jour : activités finies
 *   rules.trip.departureMarginMin avant. Champ facultatif, rétrocompatible : absent = journée complète.
 * @property {number} travelers
 * @property {'walk' | 'transit' | 'bike' | 'car'} mode
 * @property {string} [fuelType] voir FUEL_TYPES (voiture uniquement)
 * @property {number} [fuelConsumption] L/100 km (défaut rules.fuel.defaultConsumptionL100)
 * @property {'certified' | 'balanced' | 'explorer'} profile
 * @property {'relaxed' | 'balanced' | 'intense'} [pace] rythme (PACES), absent = équilibré
 * @property {'market' | 'restaurant' | 'both'} lunch
 * @property {{ wishes?: string }} [params] paramètres du séjour gardés pour une éventuelle régénération : wishes =
 *   « Vos envies pour ce séjour » (texte brut, rules.ai.wishesMaxLength au plus, wishes.js). Champ facultatif,
 *   rétrocompatible, sans changement de schemaVersion.
 * @property {'restaurant' | 'free'} dinner voir DINNER_OPTIONS (séjour migré de la version 1 : "free", sans étape de dîner)
 * @property {{ vegetarian: boolean, wheelchair: boolean }} prefs
 * @property {Lodging[]} lodgings
 * @property {Day[]} days
 * @property {Place[]} candidates au plus rules.places.maxCandidates
 * @property {{ totalKgCo2e: number, byDay: number[], byMode: Record<'walk' | 'transit' | 'bike' | 'car', number>, distanceKm: number }} [carbon]
 *   émissions estimées des déplacements (mode choisi, par jour, et comparaison des 4 modes)
 * @property {{ amount: number, currency: string }} [fuelCost]
 * @property {TripReview} [review] relecture du planning par une IA (applyReview.js, docs/ai-review.md). Champ
 *   facultatif, rétrocompatible, sans changement de schemaVersion : un séjour sans ce champ n'a pas été relu.
 * @property {PlaceImage} [hero] photo de la destination (fonction images). Champ facultatif, rétrocompatible,
 *   sans changement de schemaVersion (comme destination.wikidata) : sans lui, l'application affiche
 *   l'illustration de paysage par défaut.
 */

/**
 * @typedef {object} TripReview Relecture du planning par une IA (applyReview.js).
 * @property {'applied' | 'unchanged' | 'skipped' | 'reverted'} status applied : au moins une opération retenue ;
 *   unchanged : aucune ; skipped : pas de relecture (reason) ; reverted : version d'origine affichée (switchToOriginal)
 * @property {string} [reason] relecture non faite : "timeout", "quota", "invalid_json", "error", "disabled"…
 * @property {string | null} provider fournisseur d'IA
 * @property {string | null} model
 * @property {{ op: 'swap' | 'replace' | 'shift', dayIndex: number, reason: string | null, [k: string]: any }[]} appliedOps
 *   opérations retenues, avec les identifiants réels et le motif (texte brut)
 * @property {{ index: number, op: string | null, rejection: string }[]} rejectedOps opérations refusées et raison technique
 * @property {Record<string, string>} dayTitles titre de chaque jour ("YYYY-MM-DD" -> texte brut, 40 caractères au plus)
 * @property {string | null} summary résumé du séjour (texte brut, 280 caractères au plus)
 * @property {Day[] | null} originalDays jours avant relecture (seulement si status "applied")
 * @property {Place[]} [originalCandidates] réserve avant relecture (seulement si au moins une opération appliquée)
 * @property {Day[]} [reviewedDays] version relue, gardée pendant l'affichage de la version d'origine (status "reverted")
 * @property {Place[]} [reviewedCandidates] réserve de la version relue (status "reverted")
 * @property {string} reviewedAt date ISO
 */

const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isText = (v) => typeof v === 'string' && v.trim() !== '';

/**
 * Photo utilisable : miniature Wikimedia Commons, dimensions et crédit
 * (licence et page source) présents. Sans crédit, pas de photo.
 * @param {unknown} image
 * @returns {image is PlaceImage}
 */
export function isPlaceImage(image) {
  if (!image || typeof image !== 'object') return false;
  const i = /** @type {Record<string, any>} */ (image);
  if (typeof i.thumbUrl !== 'string' || !i.thumbUrl.startsWith('https://upload.wikimedia.org/')) return false;
  if (!isFiniteNumber(i.width) || i.width <= 0 || !isFiniteNumber(i.height) || i.height <= 0) return false;
  const c = i.credit;
  if (!c || typeof c !== 'object' || !isText(c.license) || !isText(c.sourceUrl)) return false;
  return (c.author === undefined || isText(c.author)) && (c.licenseUrl === undefined || isText(c.licenseUrl));
}
const WHEELCHAIR = ['yes', 'limited', 'no'];

/**
 * Vérifie qu'un objet respecte le format Place (champs obligatoires et types).
 * @param {unknown} place
 * @returns {place is Place}
 */
export function isPlace(place) {
  if (!place || typeof place !== 'object') return false;
  const p = /** @type {Record<string, any>} */ (place);
  if (typeof p.id !== 'string' || !p.id) return false;
  if (typeof p.name !== 'string' || !p.name.trim()) return false;
  if (!PLACE_CATEGORIES.includes(p.category)) return false;
  if (!isFiniteNumber(p.lat) || p.lat < -90 || p.lat > 90) return false;
  if (!isFiniteNumber(p.lon) || p.lon < -180 || p.lon > 180) return false;
  if (typeof p.source !== 'string' || typeof p.certified !== 'boolean') return false;
  if (!(p.indoor === null || typeof p.indoor === 'boolean')) return false;
  if (p.certification !== undefined && !CERTIFICATIONS.includes(p.certification)) return false;
  if (p.wikidata !== undefined && !/^Q\d+$/.test(p.wikidata)) return false;
  if (p.names !== undefined) {
    if (!p.names || typeof p.names !== 'object' || Array.isArray(p.names)) return false;
    if (!Object.values(p.names).every((v) => typeof v === 'string' && v.trim())) return false;
  }
  if (p.image !== undefined && !isPlaceImage(p.image)) return false;
  if (p.food !== undefined) {
    if (!p.food || typeof p.food.regional !== 'boolean') return false;
    if (p.food.wheelchair !== undefined && !WHEELCHAIR.includes(p.food.wheelchair)) return false;
    if (p.food.cuisine !== undefined && !Array.isArray(p.food.cuisine)) return false;
  }
  return true;
}
