import { generateKeyPairSync, createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  API_URL, MAX_VERSION_CODE, PlayError, TOKEN_URL, UPLOAD_URL, buildAssertion, checkPromotion, createClient,
  extractReleaseNotes, findPromotableRelease, getAccessToken, highestVersionCode, nextVersionCode,
  parseServiceAccount, promote, publishToTestTrack, readNextVersionCode, resolveVersionName, rolloutStatus
} from './googlePlay.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' }
});
const ACCOUNT_JSON = JSON.stringify({
  type: 'service_account',
  client_email: 'publication@mon-guide.iam.gserviceaccount.com',
  private_key: privateKey,
  // Jamais utilisée : l'adresse du jeton est fixe.
  token_uri: 'https://attaquant.example/token'
});
const listing = readFileSync(new URL('../../store/listing.md', import.meta.url), 'utf8');
const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const jsonResponse = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * Google Play simulé en mémoire : modifications (edits), App Bundles et
 * pistes. `fail` fait échouer une méthode donnée.
 */
function fakePlay({ bundles = [], tracks = {}, uploadedVersionCode = 9, fail } = {}) {
  const state = { bundles, tracks: structuredClone(tracks), edits: new Set(), committed: [], deleted: [], calls: [] };
  let pending = {};
  let id = 0;
  const step = (name) => {
    state.calls.push(name);
    if (fail === name) throw new PlayError(`échec simulé : ${name}`);
  };
  const client = {
    insertEdit: async () => {
      step('insertEdit');
      const edit = `edit-${++id}`;
      state.edits.add(edit);
      pending = {};
      return edit;
    },
    deleteEdit: async (edit) => {
      step('deleteEdit');
      state.edits.delete(edit);
      state.deleted.push(edit);
    },
    commitEdit: async (edit) => {
      step('commitEdit');
      Object.assign(state.tracks, pending);
      state.edits.delete(edit);
      state.committed.push(edit);
    },
    listBundles: async () => (step('listBundles'), state.bundles),
    listTracks: async () => (step('listTracks'), Object.entries(state.tracks).map(([track, releases]) => ({ track, releases }))),
    getTrack: async (_edit, track) => (step('getTrack'), { track, releases: state.tracks[track] ?? [] }),
    updateTrack: async (_edit, track, releases) => {
      step('updateTrack');
      pending[track] = releases;
    },
    uploadBundle: async (_edit, bytes) => {
      step('uploadBundle');
      state.uploaded = bytes;
      return { versionCode: uploadedVersionCode, sha256: 'x' };
    }
  };
  return { client, state };
}

describe('parseServiceAccount', () => {
  it('lit l\'adresse et la clé du compte de service', () => {
    expect(parseServiceAccount(ACCOUNT_JSON)).toEqual({ clientEmail: 'publication@mon-guide.iam.gserviceaccount.com', privateKey });
  });

  it('refuse un secret absent, illisible ou d\'un autre type, sans en recopier le contenu', () => {
    expect(() => parseServiceAccount(undefined)).toThrow(/PLAY_SERVICE_ACCOUNT_JSON manquant/);
    expect(() => parseServiceAccount('  ')).toThrow(/manquant/);
    const broken = '{"private_key": "SECRET-123"';
    expect(() => parseServiceAccount(broken)).toThrow(/illisible/);
    try {
      parseServiceAccount(broken);
    } catch (error) {
      expect(error.message).not.toContain('SECRET-123');
    }
    expect(() => parseServiceAccount(JSON.stringify({ type: 'authorized_user', client_email: 'a', private_key: 'SECRET-123' }))).toThrow(/invalide/);
    expect(() => parseServiceAccount(JSON.stringify({ type: 'service_account', client_email: 'a', private_key: 'pas une clé' }))).toThrow(/invalide/);
  });
});

describe('buildAssertion et getAccessToken', () => {
  it('signe une assertion RS256 pour l\'API Google Play, vérifiable avec la clé publique', () => {
    const jwt = buildAssertion(parseServiceAccount(ACCOUNT_JSON), 1_800_000_000);
    const [header, claims, signature] = jwt.split('.');
    expect(decode(header)).toEqual({ alg: 'RS256', typ: 'JWT' });
    expect(decode(claims)).toEqual({
      iss: 'publication@mon-guide.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/androidpublisher',
      aud: TOKEN_URL,
      iat: 1_800_000_000,
      exp: 1_800_003_600
    });
    expect(createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, signature, 'base64url')).toBe(true);
  });

  it('refuse une clé privée corrompue', () => {
    expect(() => buildAssertion({ clientEmail: 'a', privateKey: '-----BEGIN PRIVATE KEY-----\nabc\n-----END PRIVATE KEY-----' }, 1)).toThrow(/illisible/);
  });

  it('échange l\'assertion contre un jeton à l\'adresse fixe de Google (jamais token_uri du JSON)', async () => {
    const calls = [];
    const fetch = async (url, init) => {
      calls.push({ url, init });
      return jsonResponse(200, { access_token: 'jeton', expires_in: 3599 });
    };
    expect(await getAccessToken(parseServiceAccount(ACCOUNT_JSON), { fetch, now: () => 1_800_000_000_000 })).toBe('jeton');
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/token');
    const body = new URLSearchParams(calls[0].init.body);
    expect(body.get('grant_type')).toBe('urn:ietf:params:oauth:grant-type:jwt-bearer');
    expect(body.get('assertion').split('.')).toHaveLength(3);
  });

  it('en cas de refus, n\'affiche ni la réponse de Google ni la clé', async () => {
    const fetch = async () => jsonResponse(400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature. SECRET-REPONSE' });
    const promise = getAccessToken(parseServiceAccount(ACCOUNT_JSON), { fetch });
    await expect(promise).rejects.toThrow(PlayError);
    await expect(promise).rejects.toThrow(/HTTP 400 invalid_grant \(clé du compte de service refusée/);
    const message = await promise.catch((error) => error.message);
    expect(message).not.toContain('SECRET-REPONSE');
    expect(message).not.toContain('PRIVATE KEY');
  });
});

describe('createClient', () => {
  it('appelle l\'API avec le jeton, sur l\'application demandée', async () => {
    const calls = [];
    const fetch = async (url, init) => {
      calls.push({ url, method: init.method, auth: init.headers.authorization, type: init.headers['content-type'], body: init.body });
      if (url.endsWith('/edits')) return jsonResponse(200, { id: 'e1' });
      if (url.includes('/upload/')) return jsonResponse(200, { versionCode: 12 });
      if (url.endsWith('/bundles')) return jsonResponse(200, {});
      return jsonResponse(200, { track: 'internal' });
    };
    const client = createClient({ token: 'jeton', packageName: 'com.monguide.app', fetch });
    expect(await client.insertEdit()).toBe('e1');
    expect(await client.listBundles('e1')).toEqual([]);
    expect(await client.uploadBundle('e1', Buffer.from('aab'))).toEqual({ versionCode: 12 });
    await client.updateTrack('e1', 'internal', [{ versionCodes: ['12'], status: 'completed' }]);
    await client.commitEdit('e1');
    expect(calls.map((call) => `${call.method} ${call.url}`)).toEqual([
      `POST ${API_URL}/com.monguide.app/edits`,
      `GET ${API_URL}/com.monguide.app/edits/e1/bundles`,
      `POST ${UPLOAD_URL}/com.monguide.app/edits/e1/bundles?uploadType=media`,
      `PUT ${API_URL}/com.monguide.app/edits/e1/tracks/internal`,
      `POST ${API_URL}/com.monguide.app/edits/e1:commit`
    ]);
    expect(calls.every((call) => call.auth === 'Bearer jeton')).toBe(true);
    expect(calls[2].type).toBe('application/octet-stream');
    expect(JSON.parse(calls[3].body)).toEqual({ track: 'internal', releases: [{ versionCodes: ['12'], status: 'completed' }] });
  });

  it('traduit les refus en français, avec le code normalisé mais sans le texte de Google', async () => {
    const fetch = async () => jsonResponse(403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'The caller does not have permission SECRET-REPONSE' } });
    const client = createClient({ token: 'jeton', packageName: 'com.monguide.app', fetch });
    const message = await client.insertEdit().catch((error) => error.message);
    expect(message).toMatch(/HTTP 403 PERMISSION_DENIED/);
    expect(message).toMatch(/Play Console/);
    expect(message).not.toContain('SECRET-REPONSE');
    expect(message).not.toContain('jeton');
  });

  it('ignore un code d\'erreur non normalisé', async () => {
    const fetch = async () => new Response('<html>erreur</html>', { status: 502 });
    const client = createClient({ token: 'jeton', packageName: 'com.monguide.app', fetch });
    await expect(client.listTracks('e1')).rejects.toThrow(/^Liste des pistes : HTTP 502 \(Google Play indisponible/);
  });

  it('refuse un identifiant d\'application invalide', () => {
    expect(() => createClient({ token: 'jeton', packageName: '../autre' })).toThrow(/Identifiant/);
  });
});

describe('versionCode', () => {
  it('prend le plus grand versionCode des App Bundles et des pistes, plus un', () => {
    const bundles = [{ versionCode: 5 }, { versionCode: 6 }];
    const tracks = [
      { track: 'production', releases: [{ versionCodes: ['6'], status: 'completed' }] },
      { track: 'internal', releases: [{ versionCodes: ['7'], status: 'completed' }] },
      { track: 'alpha' }
    ];
    expect(highestVersionCode(bundles, tracks)).toBe(7);
    expect(nextVersionCode(highestVersionCode(bundles, tracks))).toBe(8);
  });

  it('commence à 1 sur une application sans App Bundle, ignore les valeurs invalides', () => {
    expect(highestVersionCode([], [])).toBe(0);
    expect(highestVersionCode([{ versionCode: 'abc' }, {}], [{ releases: [{ versionCodes: ['-3'] }] }])).toBe(0);
    expect(nextVersionCode(0)).toBe(1);
  });

  it('refuse de dépasser le maximum de Google Play', () => {
    expect(nextVersionCode(MAX_VERSION_CODE - 1)).toBe(MAX_VERSION_CODE);
    expect(() => nextVersionCode(MAX_VERSION_CODE)).toThrow(/maximum/);
  });

  it('lit Google Play sans rien modifier : la modification est abandonnée', async () => {
    const { client, state } = fakePlay({ bundles: [{ versionCode: 6 }], tracks: { internal: [{ versionCodes: ['7'], status: 'completed' }] } });
    expect(await readNextVersionCode(client)).toEqual({ highest: 7, next: 8 });
    expect(state.committed).toEqual([]);
    expect(state.deleted).toEqual(['edit-1']);
    expect(state.edits.size).toBe(0);
  });
});

describe('resolveVersionName', () => {
  it('prend le tag vX.Y.Z, sinon la version de package.json', () => {
    expect(resolveVersionName({ refType: 'tag', refName: 'v1.6.0', packageVersion: '1.5.0' })).toBe('1.6.0');
    expect(resolveVersionName({ refType: 'branch', refName: 'main', packageVersion: '1.5.0' })).toBe('1.5.0');
    expect(resolveVersionName({ packageVersion: '2.0.10' })).toBe('2.0.10');
  });

  it('refuse un tag ou une version mal formés', () => {
    expect(() => resolveVersionName({ refType: 'tag', refName: 'v1.6', packageVersion: '1.5.0' })).toThrow(/Tag « v1.6 » invalide/);
    expect(() => resolveVersionName({ refType: 'tag', refName: 'v1.6.0;rm', packageVersion: '1.5.0' })).toThrow(/invalide/);
    expect(() => resolveVersionName({ refType: 'branch', packageVersion: '1.5.0-beta' })).toThrow(/package.json invalide/);
  });
});

describe('extractReleaseNotes', () => {
  it('lit les notes français et anglais de store/listing.md, aux langues de la fiche Play', () => {
    const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
    const { notes, warnings } = extractReleaseNotes(listing, version);
    expect(notes.map((note) => note.language)).toEqual(['fr-FR', 'en-US']);
    expect(notes.every((note) => note.text.length > 20 && note.text.length <= 500)).toBe(true);
    expect(notes[0].text).toMatch(/^Nouveau/);
    expect(warnings).toEqual([]);
  });

  it('signale des notes rédigées pour une autre version', () => {
    const { warnings } = extractReleaseNotes(listing, '9.9.9');
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/pour la \d+\.\d+\.\d+, pas pour la 9\.9\.9/);
  });

  it('accepte des notes sans numéro de version dans leur titre, avec un avertissement', () => {
    const text = '### Notes\n\n<!-- notes:fr -->\nBonjour\n<!-- /notes:fr -->\n\n<!-- notes:en -->\nHello\n<!-- /notes:en -->\n';
    const { notes, warnings } = extractReleaseNotes(text, '1.0.0');
    expect(notes).toEqual([{ language: 'fr-FR', text: 'Bonjour' }, { language: 'en-US', text: 'Hello' }]);
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(/sans numéro de version/);
  });

  it('refuse des notes absentes, vides ou trop longues', () => {
    const block = (lang, text) => `### Notes (1.0.0)\n\n<!-- notes:${lang} -->\n${text}\n<!-- /notes:${lang} -->\n`;
    expect(() => extractReleaseNotes(block('fr', 'Bonjour'), '1.0.0')).toThrow(/notes:en/);
    expect(() => extractReleaseNotes(block('fr', ' ') + block('en', 'Hello'), '1.0.0')).toThrow(/vides/);
    expect(() => extractReleaseNotes(block('fr', 'é'.repeat(501)) + block('en', 'Hello'), '1.0.0')).toThrow(/501 caractères/);
    expect(extractReleaseNotes(block('fr', 'é'.repeat(500)) + block('en', 'Hello'), '1.0.0').notes[0].text).toHaveLength(500);
  });
});

describe('rolloutStatus et checkPromotion', () => {
  it('déploiement progressif sous 100 %, complet à 100 %', () => {
    expect(rolloutStatus('20')).toEqual({ status: 'inProgress', userFraction: 0.2 });
    expect(rolloutStatus(12.5)).toEqual({ status: 'inProgress', userFraction: 0.125 });
    expect(rolloutStatus('100')).toEqual({ status: 'completed' });
    for (const bad of ['0', '', '150', 'abc', '-5']) expect(() => rolloutStatus(bad)).toThrow(/Pourcentage/);
  });

  it('n\'autorise que les promotions d\'une piste de test vers une piste plus large', () => {
    expect(() => checkPromotion('internal', 'production')).not.toThrow();
    expect(() => checkPromotion('internal', 'alpha')).not.toThrow();
    expect(() => checkPromotion('alpha', 'production')).not.toThrow();
    for (const [from, to] of [['production', 'alpha'], ['alpha', 'internal'], ['internal', 'beta'], ['production', 'production'], ['inconnue', 'production']]) {
      expect(() => checkPromotion(from, to)).toThrow(/non autorisée/);
    }
  });
});

describe('findPromotableRelease', () => {
  const track = {
    track: 'internal',
    releases: [
      { name: '1.5.0 (8)', versionCodes: ['8'], status: 'completed' },
      { name: '1.6.0 (10)', versionCodes: ['10'], status: 'completed' },
      { name: '1.6.1 (11)', versionCodes: ['11'], status: 'draft' }
    ]
  };

  it('trouve la version demandée, ou la plus récente publiée', () => {
    expect(findPromotableRelease(track, '8').name).toBe('1.5.0 (8)');
    expect(findPromotableRelease(track, ' 10 ').name).toBe('1.6.0 (10)');
    expect(findPromotableRelease(track, '').name).toBe('1.6.0 (10)');
    expect(findPromotableRelease(track, undefined).name).toBe('1.6.0 (10)');
  });

  it('refuse une version absente de la piste de test ou en brouillon', () => {
    expect(() => findPromotableRelease(track, '9')).toThrow(/versionCode 9 absent de la piste test interne/);
    expect(() => findPromotableRelease(track, '11')).toThrow(/absent/);
    expect(() => findPromotableRelease(track, '8 OR 1')).toThrow(/invalide/);
    expect(() => findPromotableRelease({ track: 'alpha' }, '')).toThrow(/Aucune version publiée sur la piste test fermé/);
  });
});

describe('publishToTestTrack', () => {
  const notes = [{ language: 'fr-FR', text: 'Nouveau' }, { language: 'en-US', text: 'New' }];

  it('envoie l\'App Bundle sur la piste de test et valide la modification', async () => {
    const { client, state } = fakePlay({ uploadedVersionCode: 9 });
    const bytes = Buffer.from('aab');
    expect(await publishToTestTrack(client, { bytes, track: 'internal', versionName: '1.5.0', versionCode: 9, releaseNotes: notes })).toEqual({ versionCode: 9 });
    expect(state.uploaded).toBe(bytes);
    expect(state.tracks.internal).toEqual([{ name: '1.5.0 (9)', versionCodes: ['9'], status: 'completed', releaseNotes: notes }]);
    expect(state.committed).toEqual(['edit-1']);
    expect(state.deleted).toEqual([]);
  });

  it('accepte le test fermé', async () => {
    const { client, state } = fakePlay({ uploadedVersionCode: 9 });
    await publishToTestTrack(client, { bytes: Buffer.from('aab'), track: 'alpha', versionName: '1.5.0', versionCode: 9, releaseNotes: notes });
    expect(Object.keys(state.tracks)).toEqual(['alpha']);
  });

  it('refuse d\'envoyer un nouvel App Bundle directement en production, sans appeler Google', async () => {
    for (const track of ['production', 'beta', '']) {
      const { client, state } = fakePlay();
      await expect(publishToTestTrack(client, { bytes: Buffer.from('aab'), track, versionName: '1.5.0', versionCode: 9 })).rejects.toThrow(/refusée/);
      expect(state.calls).toEqual([]);
    }
  });

  it('abandonne la modification si Google lit un autre versionCode', async () => {
    const { client, state } = fakePlay({ uploadedVersionCode: 7 });
    await expect(publishToTestTrack(client, { bytes: Buffer.from('aab'), track: 'internal', versionName: '1.5.0', versionCode: 9 }))
      .rejects.toThrow(/versionCode 7, 9 attendu/);
    expect(state.calls).not.toContain('updateTrack');
    expect(state.committed).toEqual([]);
    expect(state.deleted).toEqual(['edit-1']);
  });

  it('abandonne la modification si la piste ou la validation échouent', async () => {
    for (const fail of ['updateTrack', 'commitEdit', 'uploadBundle']) {
      const { client, state } = fakePlay({ uploadedVersionCode: 9, fail });
      await expect(publishToTestTrack(client, { bytes: Buffer.from('aab'), track: 'internal', versionName: '1.5.0', versionCode: 9 })).rejects.toThrow(fail);
      expect(state.deleted).toEqual(['edit-1']);
      expect(state.tracks).toEqual({});
    }
  });
});

describe('promote', () => {
  const tracks = {
    internal: [{ name: '1.5.0 (9)', versionCodes: ['9'], status: 'completed', releaseNotes: [{ language: 'fr-FR', text: 'Nouveau' }], inAppUpdatePriority: 0 }],
    production: [{ name: '1.4.0 (6)', versionCodes: ['6'], status: 'completed' }]
  };

  it('promeut la version testée en production, en déploiement progressif', async () => {
    const { client, state } = fakePlay({ tracks });
    expect(await promote(client, { from: 'internal', to: 'production', versionCode: '', percent: '20' }))
      .toEqual({ versionCodes: ['9'], name: '1.5.0 (9)', status: 'inProgress', userFraction: 0.2 });
    expect(state.tracks.production).toEqual([{
      name: '1.5.0 (9)', versionCodes: ['9'], status: 'inProgress', userFraction: 0.2, releaseNotes: [{ language: 'fr-FR', text: 'Nouveau' }]
    }]);
    expect(state.calls).not.toContain('uploadBundle');
    expect(state.committed).toEqual(['edit-1']);
  });

  it('passe ensuite à 100 % pour la même version', async () => {
    const { client, state } = fakePlay({ tracks });
    await promote(client, { from: 'internal', to: 'production', versionCode: '9', percent: '100' });
    expect(state.tracks.production[0]).toMatchObject({ versionCodes: ['9'], status: 'completed' });
    expect(state.tracks.production[0]).not.toHaveProperty('userFraction');
  });

  it('refuse une version non testée ou une promotion à rebours, sans rien valider', async () => {
    const { client, state } = fakePlay({ tracks });
    await expect(promote(client, { from: 'internal', to: 'production', versionCode: '6', percent: '100' })).rejects.toThrow(/absent/);
    await expect(promote(client, { from: 'production', to: 'alpha', percent: '100' })).rejects.toThrow(/non autorisée/);
    await expect(promote(client, { from: 'internal', to: 'production', percent: '0' })).rejects.toThrow(/Pourcentage/);
    expect(state.committed).toEqual([]);
    expect(state.edits.size).toBe(0);
    expect(state.tracks.production).toEqual(tracks.production);
  });
});
