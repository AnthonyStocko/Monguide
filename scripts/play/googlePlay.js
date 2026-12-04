/**
 * Publication sur Google Play par l'API Google Play Developer (Android
 * Publisher v3), sans bibliothèque ni action tierce : seul ce code manipule le
 * compte de service. Utilisé par scripts/play/cli.js (workflow modèle
 * store/workflows/release.yml, store/publication-automatique.md).
 *
 * Sécurité : la clé du compte de service et le jeton d'accès ne sont jamais
 * écrits ni journalisés ; les messages d'erreur ne reprennent pas le texte
 * renvoyé par Google (contenu tiers), seulement le code HTTP, le code d'erreur
 * normalisé et une explication en français.
 */
import { createSign } from 'node:crypto';

/** Adresses fixes : jamais lues depuis le JSON du compte de service. */
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const API_URL = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications';
export const UPLOAD_URL = 'https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications';
export const SCOPE = 'https://www.googleapis.com/auth/androidpublisher';

/** Pistes de test, seules autorisées pour un nouvel App Bundle. */
export const TEST_TRACKS = ['internal', 'alpha'];
/** Promotions autorisées : toujours d'une piste de test vers une piste plus large. */
export const PROMOTIONS = {
  internal: ['alpha', 'production'],
  alpha: ['production']
};
/** versionCode maximal accepté par Google Play. */
export const MAX_VERSION_CODE = 2100000000;
/** Langues des notes de version de store/listing.md → langues de la fiche Play. */
export const NOTES_LANGUAGES = { fr: 'fr-FR', en: 'en-US' };
export const MAX_NOTES_LENGTH = 500;

const TRACK_LABELS = { internal: 'test interne', alpha: 'test fermé', beta: 'test ouvert', production: 'production' };
export const trackLabel = (track) => TRACK_LABELS[track] ?? track;

/** Erreur destinée au journal du workflow : message en français, sans secret. */
export class PlayError extends Error {
  constructor(message) {
    super(message);
    this.name = 'PlayError';
  }
}

/**
 * Lit le JSON du compte de service (secret PLAY_SERVICE_ACCOUNT_JSON). Le
 * contenu n'apparaît jamais dans les erreurs.
 */
export function parseServiceAccount(raw) {
  if (!raw || !String(raw).trim()) {
    throw new PlayError('Secret PLAY_SERVICE_ACCOUNT_JSON manquant (clé JSON du compte de service Google Play).');
  }
  let account;
  try {
    account = JSON.parse(raw);
  } catch {
    throw new PlayError('Secret PLAY_SERVICE_ACCOUNT_JSON illisible : coller le fichier JSON de la clé tel quel, sans le modifier.');
  }
  if (account?.type !== 'service_account' || typeof account.client_email !== 'string' || typeof account.private_key !== 'string' ||
      !account.private_key.includes('PRIVATE KEY')) {
    throw new PlayError('Secret PLAY_SERVICE_ACCOUNT_JSON invalide : attendu la clé JSON d\'un compte de service Google Cloud (type "service_account").');
  }
  return { clientEmail: account.client_email, privateKey: account.private_key };
}

const base64url = (value) => Buffer.from(value).toString('base64url');

/** Assertion JWT signée (RS256) échangée contre un jeton d'accès OAuth. */
export function buildAssertion({ clientEmail, privateKey }, nowSeconds) {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64url(JSON.stringify({
    iss: clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: nowSeconds,
    exp: nowSeconds + 3600
  }));
  let signature;
  try {
    signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(privateKey, 'base64url');
  } catch {
    throw new PlayError('Clé privée du compte de service illisible : recréer une clé JSON et remplacer le secret PLAY_SERVICE_ACCOUNT_JSON.');
  }
  return `${header}.${claims}.${signature}`;
}

/** Explication en français d'un échec de l'API, d'après le code HTTP. */
export function explainStatus(status) {
  if (status === 401) return 'jeton refusé : relancer ; si l\'erreur persiste, recréer la clé JSON du compte de service';
  if (status === 403) return 'accès refusé : API Google Play Android Developer non activée dans le projet Google Cloud, ou compte de service sans droits sur Mon guide dans la Play Console (Utilisateurs et autorisations ; jusqu\'à 24 h pour s\'appliquer)';
  if (status === 404) return 'introuvable : identifiant com.monguide.app inconnu de ce compte de service, ou piste jamais configurée dans la Play Console';
  if (status === 409) return 'conflit : une autre modification est en cours dans la Play Console ou un autre workflow ; réessayer plus tard';
  if (status === 400) return 'requête refusée par Google Play : versionCode déjà utilisé, notes de version dans une langue absente de la fiche, ou fiche incomplète';
  if (status === 429) return 'trop de requêtes : réessayer dans quelques minutes';
  if (status >= 500) return 'Google Play indisponible : réessayer plus tard';
  return 'erreur inattendue';
}

/** Explication d'un refus de connexion (adresse du jeton OAuth). */
export function explainTokenStatus(status) {
  if (status === 400 || status === 401) return 'clé du compte de service refusée : clé supprimée ou révoquée, ou compte de service supprimé ; recréer une clé JSON et remplacer le secret PLAY_SERVICE_ACCOUNT_JSON';
  return explainStatus(status);
}

/** Code d'erreur normalisé de Google (ex. PERMISSION_DENIED), jamais son texte libre. */
async function errorCode(response) {
  try {
    const body = await response.json();
    const code = body?.error?.status ?? body?.error;
    return typeof code === 'string' && /^[A-Za-z_]{1,64}$/.test(code) ? ` ${code}` : '';
  } catch {
    return '';
  }
}

async function failure(action, response, explain = explainStatus) {
  return new PlayError(`${action} : HTTP ${response.status}${await errorCode(response)} (${explain(response.status)}).`);
}

/** Jeton d'accès à l'API Google Play, valable une heure. */
export async function getAccessToken(account, { fetch = globalThis.fetch, now = () => Date.now() } = {}) {
  const assertion = buildAssertion(account, Math.floor(now() / 1000));
  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
    signal: AbortSignal.timeout(60_000)
  });
  if (!response.ok) throw await failure('Connexion du compte de service', response, explainTokenStatus);
  const body = await response.json();
  if (typeof body?.access_token !== 'string') throw new PlayError('Connexion du compte de service : réponse sans jeton d\'accès.');
  return body.access_token;
}

/**
 * Client minimal de l'API « edits » : toute modification passe par une
 * session (edit) validée par commit, ou abandonnée.
 */
export function createClient({ token, packageName, fetch = globalThis.fetch }) {
  if (!/^[a-zA-Z][\w]*(\.[a-zA-Z][\w]*)+$/.test(packageName ?? '')) {
    throw new PlayError(`Identifiant d'application invalide : « ${packageName} ».`);
  }
  const app = `${API_URL}/${packageName}`;
  const call = async (action, url, { method = 'GET', body, headers = {}, timeout = 60_000 } = {}) => {
    const response = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, ...headers },
      body,
      signal: AbortSignal.timeout(timeout)
    });
    if (!response.ok) throw await failure(action, response);
    return response.status === 204 ? {} : response.json().catch(() => ({}));
  };
  const json = (value) => ({ body: JSON.stringify(value), headers: { 'content-type': 'application/json' } });
  return {
    insertEdit: async () => (await call('Ouverture d\'une modification', `${app}/edits`, { method: 'POST' })).id,
    deleteEdit: (edit) => call('Abandon de la modification', `${app}/edits/${edit}`, { method: 'DELETE' }),
    commitEdit: (edit) => call('Validation de la modification', `${app}/edits/${edit}:commit`, { method: 'POST' }),
    listBundles: async (edit) => (await call('Liste des App Bundles', `${app}/edits/${edit}/bundles`)).bundles ?? [],
    listTracks: async (edit) => (await call('Liste des pistes', `${app}/edits/${edit}/tracks`)).tracks ?? [],
    getTrack: (edit, track) => call(`Lecture de la piste ${trackLabel(track)}`, `${app}/edits/${edit}/tracks/${track}`),
    updateTrack: (edit, track, releases) =>
      call(`Mise à jour de la piste ${trackLabel(track)}`, `${app}/edits/${edit}/tracks/${track}`, { method: 'PUT', ...json({ track, releases }) }),
    uploadBundle: (edit, bytes) =>
      call('Envoi de l\'App Bundle', `${UPLOAD_URL}/${packageName}/edits/${edit}/bundles?uploadType=media`, {
        method: 'POST',
        body: bytes,
        headers: { 'content-type': 'application/octet-stream' },
        timeout: 15 * 60_000
      })
  };
}

/**
 * Exécute `work` dans une modification ; la valide si `commit`, sinon (ou en
 * cas d'échec) l'abandonne pour ne rien laisser en suspens dans la Play Console.
 */
export async function withEdit(client, work, { commit = false } = {}) {
  const edit = await client.insertEdit();
  let committed = false;
  try {
    const result = await work(edit);
    if (commit) {
      await client.commitEdit(edit);
      committed = true;
    }
    return result;
  } finally {
    if (!committed) await client.deleteEdit(edit).catch(() => {});
  }
}

/** Plus grand versionCode connu de Google Play (App Bundles envoyés et pistes). */
export function highestVersionCode(bundles, tracks) {
  const codes = [
    ...bundles.map((bundle) => bundle.versionCode),
    ...tracks.flatMap((track) => (track.releases ?? []).flatMap((release) => release.versionCodes ?? []))
  ].map(Number).filter((code) => Number.isSafeInteger(code) && code > 0);
  return codes.length ? Math.max(...codes) : 0;
}

/** versionCode du prochain App Bundle : toujours supérieur à tous ceux déjà envoyés. */
export function nextVersionCode(highest) {
  const next = highest + 1;
  if (next > MAX_VERSION_CODE) throw new PlayError(`versionCode ${next} supérieur au maximum accepté par Google Play (${MAX_VERSION_CODE}).`);
  return next;
}

/** versionName x.y.z : tag vX.Y.Z s'il y en a un, sinon version de package.json. */
export function resolveVersionName({ refType, refName, packageVersion }) {
  const fromTag = refType === 'tag';
  const name = fromTag ? String(refName ?? '').replace(/^v/, '') : String(packageVersion ?? '');
  if (!/^\d+\.\d+\.\d+$/.test(name)) {
    throw new PlayError(fromTag
      ? `Tag « ${refName} » invalide : attendu vX.Y.Z (ex. v1.0.0).`
      : `Version « ${packageVersion} » de package.json invalide : attendu x.y.z.`);
  }
  return name;
}

/**
 * Notes de version de store/listing.md (blocs <!-- notes:fr --> et
 * <!-- notes:en -->), au format de l'API. `warnings` signale des notes
 * rédigées pour une autre version que celle publiée.
 */
export function extractReleaseNotes(listing, versionName) {
  const notes = [];
  const warnings = [];
  for (const [lang, language] of Object.entries(NOTES_LANGUAGES)) {
    // Titre facultatif « … (x.y.z) » juste avant le bloc : version pour laquelle les notes sont écrites.
    const match = new RegExp(`(?:\\(([^)\\n]*)\\)[ \\t]*\\n+)?<!-- notes:${lang} -->\\n([\\s\\S]*?)\\n<!-- /notes:${lang} -->`).exec(listing);
    if (!match) throw new PlayError(`Notes de version introuvables dans store/listing.md (bloc notes:${lang}).`);
    const text = match[2].trim();
    if (!text) throw new PlayError(`Notes de version vides dans store/listing.md (bloc notes:${lang}).`);
    if ([...text].length > MAX_NOTES_LENGTH) {
      throw new PlayError(`Notes de version ${lang} trop longues : ${[...text].length} caractères, ${MAX_NOTES_LENGTH} au plus.`);
    }
    const written = match[1]?.trim();
    if (versionName && written !== versionName) {
      warnings.push(written
        ? `Notes de version ${lang} rédigées pour la ${written}, pas pour la ${versionName} : mettre à jour store/listing.md.`
        : `Notes de version ${lang} sans numéro de version dans leur titre : vérifier qu'elles correspondent à la ${versionName}.`);
    }
    notes.push({ language, text });
  }
  return { notes, warnings };
}

/** Rollout en pourcentage (1 à 100) → statut et fraction d'utilisateurs de l'API. */
export function rolloutStatus(percent) {
  const value = Number(percent);
  if (!Number.isFinite(value) || value <= 0 || value > 100) {
    throw new PlayError(`Pourcentage de déploiement « ${percent} » invalide : attendu un nombre entre 1 et 100.`);
  }
  return value === 100 ? { status: 'completed' } : { status: 'inProgress', userFraction: Math.round(value * 100) / 10000 };
}

/** Vérifie qu'une promotion va d'une piste de test vers une piste plus large. */
export function checkPromotion(from, to) {
  if (!PROMOTIONS[from]?.includes(to)) {
    throw new PlayError(`Promotion ${trackLabel(from)} → ${trackLabel(to)} non autorisée : seulement ${
      Object.entries(PROMOTIONS).flatMap(([source, targets]) => targets.map((target) => `${trackLabel(source)} → ${trackLabel(target)}`)).join(', ')}.`);
  }
}

/**
 * Release à promouvoir : celle de la piste source qui contient `versionCode`,
 * ou, sans versionCode, la plus récente. Seule une version déjà publiée sur
 * la piste de test (statut completed) peut être promue.
 */
export function findPromotableRelease(track, versionCode) {
  const releases = (track?.releases ?? []).filter((release) => release.status === 'completed' && release.versionCodes?.length);
  const wanted = versionCode ? String(versionCode).trim() : '';
  if (wanted && !/^\d+$/.test(wanted)) throw new PlayError(`versionCode « ${versionCode} » invalide : attendu un nombre.`);
  const release = wanted
    ? releases.find((candidate) => candidate.versionCodes.map(String).includes(wanted))
    : [...releases].sort((a, b) => Math.max(...b.versionCodes.map(Number)) - Math.max(...a.versionCodes.map(Number)))[0];
  if (!release) {
    throw new PlayError(wanted
      ? `versionCode ${wanted} absent de la piste ${trackLabel(track?.track)} : le publier d'abord en test.`
      : `Aucune version publiée sur la piste ${trackLabel(track?.track)} : publier d'abord en test.`);
  }
  return release;
}

/** Release à créer sur une piste (champs acceptés par l'API). */
export function buildRelease({ name, versionCodes, releaseNotes, status = 'completed', userFraction }) {
  return {
    ...(name ? { name } : {}),
    versionCodes: versionCodes.map(String),
    status,
    ...(userFraction !== undefined ? { userFraction } : {}),
    ...(releaseNotes?.length ? { releaseNotes } : {})
  };
}

/** Lit l'état de Google Play et calcule le prochain versionCode (aucune écriture). */
export async function readNextVersionCode(client) {
  return withEdit(client, async (edit) => {
    const highest = highestVersionCode(await client.listBundles(edit), await client.listTracks(edit));
    return { highest, next: nextVersionCode(highest) };
  });
}

/**
 * Envoie un App Bundle sur une piste de test (jamais en production) et valide
 * la modification. Vérifie que Google lit bien le versionCode attendu.
 */
export async function publishToTestTrack(client, { bytes, track, versionName, versionCode, releaseNotes }) {
  if (!TEST_TRACKS.includes(track)) {
    throw new PlayError(`Piste « ${track} » refusée : un nouvel App Bundle part d'abord en test (${TEST_TRACKS.join(' ou ')}), puis il est promu.`);
  }
  return withEdit(client, async (edit) => {
    const bundle = await client.uploadBundle(edit, bytes);
    if (versionCode !== undefined && Number(bundle?.versionCode) !== Number(versionCode)) {
      throw new PlayError(`App Bundle envoyé avec le versionCode ${bundle?.versionCode}, ${versionCode} attendu : rien n'est publié.`);
    }
    const code = Number(bundle.versionCode);
    await client.updateTrack(edit, track, [buildRelease({ name: `${versionName} (${code})`, versionCodes: [code], releaseNotes })]);
    return { versionCode: code };
  }, { commit: true });
}

/** Promeut une version déjà testée vers une piste plus large (même App Bundle, sans nouveau build). */
export async function promote(client, { from, to, versionCode, percent }) {
  checkPromotion(from, to);
  const rollout = rolloutStatus(percent);
  return withEdit(client, async (edit) => {
    const source = findPromotableRelease(await client.getTrack(edit, from), versionCode);
    const release = buildRelease({ ...source, ...rollout });
    await client.updateTrack(edit, to, [release]);
    return { versionCodes: release.versionCodes, name: source.name, ...rollout };
  }, { commit: true });
}
