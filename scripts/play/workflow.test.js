import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

/**
 * Modèle de workflow store/workflows/release.yml (à copier dans
 * .github/workflows/) et ligne de commande scripts/play/cli.js : règles de
 * déclenchement, de secrets et de pistes.
 */

const CLI = fileURLToPath(new URL('./cli.js', import.meta.url));
const workflow = readFileSync(new URL('../../store/workflows/release.yml', import.meta.url), 'utf8');
const guide = readFileSync(new URL('../../store/publication-automatique.md', import.meta.url), 'utf8');
const lines = workflow.split('\n');
const code = lines.filter((line) => !line.trimStart().startsWith('#'));

const dirs = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Lance la ligne de commande sans aucun secret hérité de l'environnement. */
function run(args, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'play-cli-'));
  dirs.push(dir);
  const result = spawnSync(process.execPath, [CLI, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: join(dir, 'output'), ...env }
  });
  let output = '';
  try {
    output = readFileSync(join(dir, 'output'), 'utf8');
  } catch {
    // Pas de sortie GitHub.
  }
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, output };
}

/** Bloc YAML (lignes indentées) qui suit la ligne `start`. */
function block(start) {
  const index = code.findIndex((line) => line.trimEnd() === start);
  expect(index, start).toBeGreaterThanOrEqual(0);
  const indent = start.length - start.trimStart().length;
  const end = code.findIndex((line, i) => i > index && line.trim() && line.length - line.trimStart().length <= indent);
  return code.slice(index + 1, end === -1 ? undefined : end).join('\n');
}

describe('modèle de workflow store/workflows/release.yml', () => {
  it('se déclenche seulement sur un tag de version ou à la demande, jamais à chaque commit', () => {
    const on = block('on:');
    expect(on).toMatch(/^ {2}push:\n {4}tags: \['v\*'\]$/m);
    expect(on).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(on).not.toMatch(/branches|pull_request|schedule/);
    expect(on.split('\n').filter((line) => /^ {2}\S/.test(line))).toEqual(['  push:', '  workflow_dispatch:']);
  });

  it('n\'envoie un nouvel App Bundle que sur une piste de test', () => {
    const testTracks = block('      piste_test:');
    expect(testTracks).toMatch(/options: \[internal, alpha\]/);
    expect(testTracks).toMatch(/default: internal/);
    expect(workflow).toMatch(/PISTE: \$\{\{ inputs\.piste_test \|\| 'internal' \}\}/);
    expect(block('      depuis:')).toMatch(/options: \[internal, alpha\]/);
  });

  it('lit chaque secret uniquement dans l\'environnement d\'une étape (env:), jamais dans une commande', () => {
    const secretLines = code.filter((line) => line.includes('secrets.'));
    expect(secretLines.length).toBeGreaterThan(0);
    for (const line of secretLines) {
      expect(line).toMatch(/^ {10}[A-Z0-9_]+: \$\{\{ secrets\.([A-Z0-9_]+) \}\}$/);
      const index = code.indexOf(line);
      const header = code.slice(0, index).reverse().find((candidate) => /^ {8}\S/.test(candidate));
      expect(header, line).toBe('        env:');
    }
  });

  it('documente chaque secret utilisé, dans le modèle et dans la marche à suivre', () => {
    const secrets = [...new Set([...workflow.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]))].sort();
    expect(secrets).toEqual([
      'ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'ANDROID_KEY_ALIAS', 'ANDROID_KEY_PASSWORD',
      'PLAY_SERVICE_ACCOUNT_JSON', 'VITE_SUPABASE_ANON_KEY', 'VITE_SUPABASE_URL'
    ]);
    const header = lines.filter((line) => line.startsWith('#')).join('\n');
    for (const secret of secrets) {
      expect(header, secret).toContain(secret);
      expect(guide, secret).toContain(secret);
    }
  });

  it('n\'utilise que des actions officielles (aucune action tierce ne reçoit de secret)', () => {
    const actions = code.filter((line) => line.includes('uses:')).map((line) => line.split('uses:')[1].trim());
    expect(actions.length).toBeGreaterThan(0);
    for (const action of actions) expect(action).toMatch(/^actions\/[a-z-]+@v\d+$/);
  });

  it('limite les droits du jeton GitHub et sérialise les envois', () => {
    expect(block('permissions:').trim()).toBe('contents: read');
    expect(block('concurrency:')).toMatch(/group: release-google-play\n {2}cancel-in-progress: false/);
  });

  it('passe le versionCode lu sur Google Play au build et à l\'envoi', () => {
    expect(workflow).toMatch(/id: code\n(.*\n){0,3} {8}run: node scripts\/play\/cli\.js version-code/);
    expect(workflow).toContain('-PmonguideVersionCode=${{ steps.code.outputs.code }}');
    expect(workflow).toContain('--version-code "${{ steps.code.outputs.code }}"');
    expect(workflow).not.toContain('github.run_number');
  });

  it('n\'appelle que des commandes existantes de scripts/play/cli.js', () => {
    const used = [...new Set([...workflow.matchAll(/node scripts\/play\/cli\.js ([a-z-]+)/g)].map((match) => match[1]))].sort();
    expect(used).toEqual(['promote', 'publish', 'version-code', 'version-name']);
    const known = run([]).stderr;
    for (const command of used) expect(known).toContain(command);
  });

  it('écrit le fichier sans tabulation ni fin de ligne Windows', () => {
    expect(workflow).not.toMatch(/\t|\r/);
  });
});

describe('scripts/play/cli.js', () => {
  it('refuse une commande inconnue', () => {
    const result = run(['publier-en-production']);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/version-name, version-code, publish, promote/);
  });

  it('version-name : tag vX.Y.Z, sinon package.json', () => {
    const version = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
    expect(run(['version-name'], { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v2.3.4' }).output).toBe('name=2.3.4\n');
    expect(run(['version-name'], { GITHUB_REF_TYPE: 'branch', GITHUB_REF_NAME: 'main' }).output).toBe(`name=${version}\n`);
    const bad = run(['version-name'], { GITHUB_REF_TYPE: 'tag', GITHUB_REF_NAME: 'v2', GITHUB_ACTIONS: 'true' });
    expect(bad.status).toBe(1);
    expect(bad.stderr).toMatch(/^::error::Tag « v2 » invalide/);
    expect(bad.output).toBe('');
  });

  it('version-code : explique l\'absence du secret, sans appeler Google', () => {
    const result = run(['version-code']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/PLAY_SERVICE_ACCOUNT_JSON manquant/);
    expect(result.output).toBe('');
  });

  it('ne recopie jamais le contenu d\'un secret invalide', () => {
    const result = run(['version-code'], { PLAY_SERVICE_ACCOUNT_JSON: '{"private_key":"SECRET-123", ' });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/illisible/);
    expect(result.stdout + result.stderr).not.toContain('SECRET-123');
  });

  it('publish : vérifie les options avant toute connexion', () => {
    expect(run(['publish', '--track', 'internal']).stderr).toMatch(/--aab manquante/);
    expect(run(['publish', '--aab', 'absent.aab', '--track', 'internal']).stderr).toMatch(/App Bundle introuvable/);
    const pkg = fileURLToPath(new URL('../../package.json', import.meta.url));
    expect(run(['publish', '--aab', pkg, '--track', 'internal', '--version-name', '1.5.0', '--version-code', 'abc']).stderr)
      .toMatch(/--version-code invalide/);
  });

  it('promote : options requises', () => {
    const result = run(['promote', '--to', 'production']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/--from manquante/);
  });
});
