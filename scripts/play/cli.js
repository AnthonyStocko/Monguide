#!/usr/bin/env node
/**
 * Publication sur Google Play (workflow modèle store/workflows/release.yml,
 * marche à suivre dans store/publication-automatique.md).
 *
 * Le JSON du compte de service est lu uniquement dans la variable
 * d'environnement PLAY_SERVICE_ACCOUNT_JSON (secret GitHub du même nom,
 * exposé par le workflow à l'étape qui en a besoin). L'identifiant de
 * l'application vient de capacitor.config.json (appId).
 *
 *   node scripts/play/cli.js version-name
 *     versionName x.y.z : tag vX.Y.Z (GITHUB_REF_TYPE, GITHUB_REF_NAME), sinon package.json ;
 *     sortie GitHub "name"
 *   node scripts/play/cli.js version-code
 *     plus grand versionCode connu de Google Play + 1 (lecture seule, sert aussi
 *     à vérifier l'accès du compte de service) ; sortie GitHub "code"
 *   node scripts/play/cli.js publish --aab mon-guide.aab --track internal|alpha
 *       --version-name 1.5.0 --version-code 8
 *     envoie l'App Bundle sur une piste de test, avec les notes de version de
 *     store/listing.md ; la production est refusée
 *   node scripts/play/cli.js promote --from internal|alpha --to alpha|production
 *       [--version-code 8] [--percent 20]
 *     promeut une version déjà publiée en test (la plus récente sans
 *     --version-code), en déploiement progressif si --percent < 100
 */
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import {
  PlayError, createClient, extractReleaseNotes, getAccessToken, parseServiceAccount, promote,
  publishToTestTrack, readNextVersionCode, resolveVersionName, trackLabel
} from './googlePlay.js';

const root = new URL('../../', import.meta.url);
const readText = (path) => readFileSync(new URL(path, root), 'utf8');
const output = (line) => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, `${line}\n`);
const warn = (message) => console.log(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `Attention : ${message}`);

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    aab: { type: 'string' },
    track: { type: 'string' },
    from: { type: 'string' },
    to: { type: 'string' },
    'version-name': { type: 'string' },
    'version-code': { type: 'string' },
    percent: { type: 'string', default: '100' }
  }
});

const required = (name) => {
  if (!values[name]) throw new PlayError(`Option --${name} manquante.`);
  return values[name];
};

async function client() {
  const account = parseServiceAccount(process.env.PLAY_SERVICE_ACCOUNT_JSON);
  const token = await getAccessToken(account);
  const packageName = JSON.parse(readText('capacitor.config.json')).appId;
  return { play: createClient({ token, packageName }), packageName };
}

const commands = {
  'version-name': async () => {
    const name = resolveVersionName({
      refType: process.env.GITHUB_REF_TYPE,
      refName: process.env.GITHUB_REF_NAME,
      packageVersion: JSON.parse(readText('package.json')).version
    });
    console.log(`versionName ${name}`);
    output(`name=${name}`);
  },

  'version-code': async () => {
    const { play, packageName } = await client();
    const { highest, next } = await readNextVersionCode(play);
    console.log(`Accès à ${packageName} vérifié. Plus grand versionCode sur Google Play : ${highest || 'aucun'} ; prochain : ${next}.`);
    output(`code=${next}`);
  },

  publish: async () => {
    const aab = required('aab');
    if (!existsSync(aab)) throw new PlayError(`App Bundle introuvable : ${aab}.`);
    const track = required('track');
    const versionName = required('version-name');
    const versionCode = Number(required('version-code'));
    if (!Number.isSafeInteger(versionCode) || versionCode <= 0) throw new PlayError('Option --version-code invalide : attendu un nombre entier positif.');
    const { notes, warnings } = extractReleaseNotes(readText('store/listing.md'), versionName);
    warnings.forEach(warn);
    const { play } = await client();
    const result = await publishToTestTrack(play, { bytes: readFileSync(aab), track, versionName, versionCode, releaseNotes: notes });
    console.log(`Mon guide ${versionName} (versionCode ${result.versionCode}) publiée sur la piste ${trackLabel(track)}.`);
    output(`code=${result.versionCode}`);
  },

  promote: async () => {
    const from = required('from');
    const to = required('to');
    const { play } = await client();
    const result = await promote(play, { from, to, versionCode: values['version-code'], percent: values.percent });
    const share = result.status === 'completed' ? 'tous les utilisateurs' : `${Math.round(result.userFraction * 1000) / 10} % des utilisateurs`;
    console.log(`${result.name ?? 'Version'} (versionCode ${result.versionCodes.join(', ')}) promue de ${trackLabel(from)} vers ${trackLabel(to)}, pour ${share}.`);
  }
};

const command = positionals[0];
if (!commands[command]) {
  console.error(`Commande inconnue « ${command ?? ''} » : ${Object.keys(commands).join(', ')}.`);
  process.exit(2);
}
try {
  await commands[command]();
} catch (error) {
  // Seuls nos messages (PlayError) sont affichés ; une autre erreur pourrait
  // contenir une réponse de Google ou un extrait de la clé.
  const message = error instanceof PlayError ? error.message
    : error?.name === 'TimeoutError' ? 'Google Play ne répond pas (délai dépassé) : réessayer plus tard.'
    : `Échec inattendu (${error?.name ?? 'Error'}).`;
  console.error(process.env.GITHUB_ACTIONS ? `::error::${message}` : message);
  process.exit(1);
}
