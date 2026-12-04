# Mon guide

Guide touristique sur-mesure (France et Europe), en architecture hybride :

- `src/` : l'application (Vite + React + Tailwind CSS v4), empaquetée pour
  Android avec Capacitor (`android/`, versionné). Elle ne parle qu'à
  Supabase, via `src/services/api.js` (seule exception : les tuiles de carte).
- `supabase/` : le serveur (migrations PostgreSQL, Edge Functions en Deno).
- `supabase/functions/_shared/domain/` : le domaine partagé (fonctions pures,
  testées), importé par l'application via l'alias `@domain`.
- `docs/api.md` : contrat d'API versionné.
- `docs/design-system.md` : design system « Carnet de voyage » (jetons,
  animations, photos, contrastes vérifiés) ; vitrine sur /debug/theme.

## Prérequis

- Node.js 24 et npm.
- Pour construire l'APK en local seulement : JDK 21 et le SDK Android
  (sinon, utiliser le workflow GitHub, voir « Application Android »).

## Installation et lancement

```
npm ci
cp .env.example .env    # puis renseigner l'URL et la clé publique Supabase
npm run dev             # application sur http://localhost:5173
npm test                # tests Vitest (application, domaine partagé, serveur)
npm run build           # build de l'application Android dans dist/
npm run build:web       # build de la version web dans dist-web/
```

Variables d'environnement de l'application : **uniquement**
`VITE_SUPABASE_URL` et `VITE_SUPABASE_ANON_KEY` (Supabase > Project Settings
> API). Aucune autre clé dans l'application ; la clé `service_role` reste
côté serveur. Le serveur est déployé par son propre workflow (voir plus bas).

## Application Android

Le dossier `android/` a été créé une seule fois (`npm run build` puis
`npx cap add android`) et il est versionné. Ne jamais relancer `cap add`.

- **Sans Android Studio** : le workflow `.github/workflows/android.yml`
  construit un APK de débogage à chaque push sur `main` qui touche
  l'application (ou à la demande : Actions > Application Android > Run
  workflow). L'APK est à télécharger dans les artefacts du run
  (`mon-guide-debug-apk`). Secrets GitHub requis : `VITE_SUPABASE_URL` et
  `VITE_SUPABASE_ANON_KEY`. La marche à suivre pour une version release
  signée est décrite en commentaire dans le workflow.
- **En local** :

  ```
  npm run build
  npx cap sync android
  cd android && ./gradlew assembleDebug   # APK : android/app/build/outputs/apk/debug/
  ```

  ou `npm run android` pour ouvrir le projet dans Android Studio.

Identifiant de l'application : `com.monguide.app` (`capacitor.config.json`),
à vérifier et fixer définitivement avant la première publication sur le
Play Store.

Permissions Android : Internet ; localisation (« Utiliser ma position »,
demandée au moment du clic) ; notifications (`POST_NOTIFICATIONS`, Android
13 et plus) ; alarmes exactes (`SCHEDULE_EXACT_ALARM`, accordée par
l'utilisateur ; sans elle, les rappels peuvent arriver avec quelques minutes
de retard) ; `RECEIVE_BOOT_COMPLETED` et `WAKE_LOCK` (rappels réinscrits au
redémarrage du téléphone). `USE_EXACT_ALARM`, réservée par Google Play aux
réveils et agendas, n'est jamais déclarée (le workflow le vérifie dans le
manifeste fusionné).

## Publication sur Google Play

- **Release signée** : pousser un tag `vX.Y.Z` (`git tag v1.0.0 && git push
  origin v1.0.0`). Le workflow `.github/workflows/release.yml` construit
  l'Android App Bundle (`.aab`, format exigé par Google Play) et une APK
  release de test, minifiés (R8) et signés, publiés en artefacts
  (`mon-guide-X.Y.Z-aab`, `mon-guide-X.Y.Z-release-apk`). `versionName` = tag
  sans le « v » (aussi affichée dans l'application) ; `versionCode` = numéro
  d'exécution du workflow, qui augmente à chaque release.
- **Keystore d'upload** : jamais dans le dépôt (`*.jks` et
  `keystore.properties` sont exclus par `android/.gitignore`). Il est fourni
  au workflow par les secrets GitHub `ANDROID_KEYSTORE_BASE64` (fichier en
  base64), `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` et
  `ANDROID_KEY_PASSWORD`. **Sauvegarder le fichier `.jks` et ses mots de
  passe hors de GitHub** (gestionnaire de mots de passe, sauvegarde chiffrée) :
  les secrets GitHub ne peuvent pas être relus.
- **Signature des applications par Google Play (recommandée)** : à activer à la
  création de l'application dans la Play Console. Google conserve la clé de
  signature ; le keystore du dépôt n'est qu'une clé d'upload, réinitialisable
  auprès de Google en cas de perte. Sans elle, perdre le keystore empêche
  toute mise à jour de l'application.
- **Build release en local** (facultatif) : créer `android/keystore.properties`
  (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`), puis
  `cd android && ./gradlew bundleRelease -PmonguideVersionCode=1 -PmonguideVersionName=1.0.0`.
- **Une nouvelle version par évolution de l'application** : l'APK embarque
  son code (`webDir: dist`, aucune adresse distante), donc une modification
  de `src/` n'atteint Android qu'avec une version publiée sur Google Play ;
  la version web et le serveur, eux, sont déployés à chaque push sur `main`.
- **Publication automatique (préparée, à installer)** : le modèle
  `store/workflows/release.yml` remplace `release.yml`. Tag `vX.Y.Z` ou
  « Run workflow » : App Bundle construit et envoyé par l'API Google Play
  sur le test interne (ou fermé), jamais directement en production ; action
  `promouvoir` pour la production, en déploiement progressif ; versionCode =
  plus grand versionCode connu de Google Play + 1 ; notes de version de
  `store/listing.md`. Logique dans `scripts/play/` (sans dépendance ni action
  tierce), secret supplémentaire `PLAY_SERVICE_ACCOUNT_JSON`. Mise en place
  (compte de service, droits Play Console, secret, copie du modèle) :
  `store/publication-automatique.md`.
- **Fiche, sécurité des données, checklist** : dossier `store/`
  (`node store/check-listing.mjs` vérifie les longueurs de la fiche).

## Version web (iPhone, Mac, PC)

Le même code est publié comme application web, sans duplication d'écran ni
de logique métier.

- **Adaptateurs de plateforme** (`src/platform/`) : toute fonction qui dépend
  d'un plugin Capacitor a deux implémentations, `*.native.js` (plugin,
  application Android) et `*.web.js` (API du navigateur). Le reste de
  l'application n'importe jamais `@capacitor/*`.

  | Adaptateur | Android | Web |
  |---|---|---|
  | `preferences` | `@capacitor/preferences` | IndexedDB (base `mon-guide-settings`), jamais `localStorage` |
  | `geolocation` | `@capacitor/geolocation` | `navigator.geolocation` (HTTPS), au toucher uniquement |
  | `shareFile` (export PDF) | `@capacitor/filesystem` + `@capacitor/share` | partage avec fichier sur appareil tactile (iPhone), sinon téléchargement |
  | `haptics` | `@capacitor/haptics` | sans effet ; réglage « Vibrations » masqué |
  | `lifecycle` | `@capacitor/app` (`appStateChange`) | événement `visibilitychange` |
  | `network` | `@capacitor/network` | `navigator.onLine`, événements `online`/`offline` |
  | `directions` (« Itinéraire ») | lien `geo:` | Plans (`maps.apple.com`) sur iPhone, iPad et Mac ; Google Maps ailleurs |
  | `notifications` | `@capacitor/local-notifications` (rappels programmés sur le téléphone) | Web Push : abonnement de l'appareil, rappels envoyés par le serveur |
  | `install` | sans objet (toujours installée) | `beforeinstallprompt`, mode `standalone`, `navigator.storage.persist()` |
  | `appUpdate` | sans objet (Play Store) | service worker (`virtual:pwa-register`) |

- **Build** : `npm run build:web` (mode Vite `web`, `VITE_TARGET=web` à la
  compilation) écrit `dist-web/`, sans aucun plugin natif. `npm run
  preview:web` sert ce dossier en local avec les en-têtes de sécurité de
  l'hébergement. `npm run build` (Android, `dist/`) est inchangé.
- **Hébergement** : Cloudflare Workers, fichiers statiques (trafic
  illimité en offre gratuite, HTTPS et domaine personnalisé, en-têtes par
  fichier). Le
  build écrit `dist-web/_headers`
  (`scripts/web/hosting.js`) : Content-Security-Policy limitée à
  l'application, au projet Supabase, aux tuiles de la carte et à
  `upload.wikimedia.org` ; `X-Content-Type-Options` ; `Referrer-Policy` ;
  cache d'un an pour `assets/` (noms avec empreinte), aucun cache pour
  `index.html` et le service worker. Toutes les adresses renvoient vers
  `index.html` (`wrangler.jsonc`).
- **Déploiement par Cloudflare (Workers Builds)**, à chaque push sur
  `main` : projet Workers « monguide » relié au dépôt, décrit par
  `wrangler.jsonc` (fichiers statiques de `dist-web/`, toute adresse
  inconnue renvoie `index.html`). Dans Cloudflare > Settings > Build :
  commande de construction `npm run build:web` (et non `npm run build`, qui
  écrit le build Android dans `dist/`), commande de déploiement
  `npx wrangler deploy`, variables de construction `VITE_SUPABASE_URL` et
  `VITE_SUPABASE_ANON_KEY` (les mêmes que pour Android), pour les rappels
  `VITE_VAPID_PUBLIC_KEY`, et `MONGUIDE_VERSION` (x.y.z) pour le numéro
  affiché dans « À propos » (sinon celui de `package.json`).
- **Adresse autorisée par le serveur** : l'origine de la version web
  (`https://monguide.<compte>.workers.dev`, sans barre finale ; plusieurs
  adresses séparées par des virgules) va dans le secret Supabase
  `WEB_APP_ORIGINS` (`npx supabase secrets set WEB_APP_ORIGINS=…` ou
  tableau de bord > Edge Functions > Secrets ; lu par
  `supabase/functions/_shared/cors.js`), puis, dans Supabase >
  Authentication > URL Configuration, dans « Redirect URLs ». Sans cela, le
  navigateur bloque tous les appels au serveur (erreur CORS).
- **Application installable (PWA)** : `vite-plugin-pwa` 2.0.0 (Workbox),
  actif dans le build web seulement ; réglages dans `scripts/web/pwa.js`.
  - Manifeste (`manifest.webmanifest`) et balises pour l'iPhone ajoutés au
    build web. Icônes 192, 512, « maskable » et 180 × 180 générées par
    `npm run brand` dans `assets/web/`, publiées dans `dist-web/icons/`.
  - Service worker (`sw.js`) : l'application (HTML, JS, CSS, polices,
    icônes) est mise en cache pour démarrer hors ligne. Aucune réponse de
    Supabase n'y passe (l'application garde son cache IndexedDB). Tuiles de
    la carte : seules celles déjà affichées, 200 au plus, 7 jours.
  - Nouvelle version : bandeau « Une nouvelle version de Mon guide est
    prête » et bouton « Mettre à jour » (`UpdateBanner`), jamais de
    rechargement forcé.
  - Stockage durable : `navigator.storage.persist()` demandé une fois, dès
    le premier séjour enregistré. S'il est refusé, ou sur iPhone tant que
    l'application n'est pas installée, un message invite une seule fois à
    l'installer ou à se connecter (jamais avec un compte).
  - Aide à l'installation (`InstallCoach`, et « Installer Mon guide » dans
    les réglages) : bouton du navigateur sur ordinateur (Chrome, Edge), lien
    vers Google Play sur Android, écran en trois étapes sur iPhone (Safari),
    au plus une fois par semaine et refusable. Rien dans l'application
    installée.
- **Rappels (Web Push)** : un navigateur ne sait pas programmer une
  notification. Sur le web, l'application envoie au serveur la liste des
  rappels attendus de chaque séjour (fonction `push-schedule`), et le
  serveur les envoie à l'heure prévue (`push-send`, chaque minute par
  pg_cron). Sur Android, rien ne change : notifications locales.
  - Clés VAPID, à générer **une seule fois** :

    ```
    npx web-push generate-vapid-keys
    ```

    La clé **publique** va dans `VITE_VAPID_PUBLIC_KEY` (`.env` en local,
    variable de construction Cloudflare en ligne). La clé **privée** va uniquement
    dans les secrets Supabase, jamais dans le dépôt, GitHub ou l'application :

    ```
    npx supabase secrets set VAPID_PUBLIC_KEY=<clé publique> VAPID_PRIVATE_KEY=<clé privée> VAPID_SUBJECT=mailto:<adresse de contact>
    ```

    (ou tableau de bord Supabase > Edge Functions > Secrets). Changer de clés
    invalide tous les abonnements existants.
  - Tâche planifiée : elle réutilise les secrets Vault `monguide_project_url`
    et `monguide_service_role_key` (voir « Mise en place de Supabase »).
  - Envoi : chiffrement et signature écrits avec l'API Web Crypto
    (`supabase/functions/_shared/push/webPush.js`), sans bibliothèque côté
    serveur ; les tests les vérifient contre la bibliothèque de référence
    `web-push` (dépendance de développement).
  - Permission demandée seulement à l'appui sur « Activer les rappels »,
    après l'écran d'explication. Sur iPhone, les rappels ne sont proposés que
    dans l'application ajoutée à l'écran d'accueil.
  - Confidentialité : le texte envoyé ne contient ni adresse ni titre d'étape
    personnelle ; rappels supprimés 7 jours après l'envoi, abonnements après
    90 jours sans utilisation ou dès qu'ils sont révoqués.
  - Rotation des clés VAPID (clé privée compromise, ou changement
    d'expéditeur) : générer une nouvelle paire, remplacer les trois secrets
    Supabase et la variable Cloudflare `VITE_VAPID_PUBLIC_KEY`, puis relancer
    le déploiement Cloudflare. Les abonnements créés avec l'ancienne clé ne peuvent plus
    recevoir de message : le service de push les refuse, `push-send` les
    supprime à la première tentative, et chaque appareil doit réactiver ses
    rappels (Réglages > Rappels). Vider `push_subscriptions` au moment du
    changement évite ces envois inutiles.
- **Adresses publiques et contact** (version web, Play Store, pages
  légales, adresse e-mail) : rubrique `public` de `rules.js`, surchargeable
  par `app_config` sans nouvelle version (`docs/api.md`) ; liste complète
  et liens suivis dans `docs/liens-publics.md`. Pages statiques
  (`decouvrir.html`, `confidentialite.html`, `mentions-legales.html`,
  `suppression-compte.html`, `suppression-donnees.html`) dans `public/`, publiées avec la version web.
  La variable GitHub `WEB_APP_URL` ne sert plus qu'aux anciennes pages
  GitHub Pages (`site/`, `pages.yml`).
- **Liens ouverts par l'application Android** (Android App Links, depuis
  1.2.0) : les liens d'invitation `https://monguide.mgapp.workers.dev/rejoindre/…`
  ouvrent l'application quand elle est installée (intent-filter
  `autoVerify` de `android/app/src/main/AndroidManifest.xml`, adresse lue par
  `onAppUrlOpen`). Le build web publie `/.well-known/assetlinks.json` à
  partir de la variable de **build** Cloudflare `ANDROID_CERT_SHA256` :
  - elle contient les empreintes SHA-256 séparées par des virgules ;
  - y mettre la clé de signature de Google Play (Play Console, page
    « Protégé avec Play ») et la clé d'importation (APK de test de
    `release.yml`) ;
  - renseignée le 2026-10-16 ;
  - vérification : <https://digitalassetlinks.googleapis.com/v1/statements:list?source.web.site=https://monguide.mgapp.workers.dev&relation=delegate_permission/common.handle_all_urls>.

  Sans application installée, ou avec la 1.1.x, le lien s'ouvre dans le
  navigateur.
- **Sur le web, par rapport à Android** : pas de vibrations ni de réglage
  « Wi-Fi uniquement » (les photos d'un séjour sont enregistrées dès qu'il y
  a du réseau) ; « À propos » affiche « Version web » (numéro fourni par
  `MONGUIDE_VERSION`, sinon `package.json`) et, sur un téléphone Android, un lien vers Google Play.
- **Limites connues sur iPhone** :
  - les rappels n'existent que dans l'application ajoutée à l'écran d'accueil
    (iOS 16.4 et plus) ; dans Safari, les réglages l'expliquent et renvoient
    vers l'aide à l'installation ;
  - hors installation, Safari peut effacer les données d'un site peu utilisé
    (séjours sans compte compris) : l'application invite à l'installer ou à
    se connecter, le compte restant la garantie ;
  - l'installation ne se fait que depuis Safari (Partager > Sur l'écran
    d'accueil) : l'aide n'est pas proposée dans les autres navigateurs ;
  - l'application installée et Safari ne partagent pas leurs données : sans
    compte, un séjour créé dans Safari n'apparaît pas dans l'application
    installée ;
  - les rappels demandent une connexion au moment de l'envoi ; téléphone
    éteint ou hors réseau plus de 15 minutes, le rappel est perdu.
- **Mesures** (13 octobre 2026, `npm run build:web`) :

  | Mesure | Objectif | Résultat |
  |---|---|---|
  | JS + CSS au premier chargement, compressés (gzip) | moins de 1 Mo | **564 Ko** (JS 549 Ko, CSS 15 Ko) ; 443 Ko en brotli |
  | Export PDF (chargé seulement à l'export) | hors objectif | 230 Ko gzip, plus les polices |
  | Mise en cache par le service worker | — | 39 fichiers, 4,4 Mo (polices du PDF comprises) |
  | Lighthouse mobile, performance | 80 ou plus | **non mesuré** |
  | Lighthouse mobile, accessibilité | 80 ou plus | **non mesuré** |
  | Premier affichage en 4G | moins de 3 s | **non mesuré** |

  Les trois dernières lignes se mesurent sur la version déployée (Chrome >
  Outils de développement > Lighthouse > Mobile, ou
  `npx lighthouse https://app.… --form-factor=mobile`) : à compléter après le
  premier déploiement.
- **Contrôles avant publication** : parcours complet (créer un séjour,
  l'afficher, carte, modifier un horaire, ajouter une étape, export PDF,
  connexion et synchronisation, rappel) sur iPhone (Safari, puis application
  installée, avec VoiceOver), Mac (Safari), PC (Chrome et Edge, au clavier
  seul) et Android (application native, non-régression).
- **Mise en page** : sur le web, l'application reste une colonne centrée de
  480 px au plus, sur fond sable, avec le logo à gauche au-delà de 1024 px
  (`data-target="web"` sur `<html>`, voir `src/index.css`).

## Pages web publiques

Le dossier `site/` (politique de confidentialité et suppression de compte,
en français et en anglais) est publié sur GitHub Pages par
`.github/workflows/pages.yml` : https://anthonystocko.github.io/Monguide/.
`site/config.js` (URL et clé publique Supabase) est généré au déploiement
depuis les secrets GitHub et n'est pas versionné. La page de suppression
utilise la même connexion par code e-mail que l'application (sans jamais
créer de compte), puis la fonction `delete-account` ; l'origine
`https://anthonystocko.github.io` est autorisée par le serveur (CORS).

## Pays pris en charge (32)

Union européenne : Allemagne, Autriche, Belgique, Bulgarie, Chypre, Croatie,
Danemark, Espagne, Estonie, Finlande, France, Grèce, Hongrie, Irlande,
Italie, Lettonie, Lituanie, Luxembourg, Malte, Pays-Bas, Pologne, Portugal,
Roumanie, Slovaquie, Slovénie, Suède, Tchéquie.

Hors Union européenne : Islande, Liechtenstein, Norvège, Royaume-Uni, Suisse.

Liste de référence : `supabase/functions/_shared/domain/config/countries.js`.
La France a des sources nationales dédiées (Mérimée, Muséofile, INAO, prix
des carburants) ; les autres pays utilisent Wikidata et OpenStreetMap.

## Mise en place de Supabase (une fois)

1. **Créer le projet** sur supabase.com, dans une région de l'Union
   européenne (Mon guide : `eu-west-1`, Irlande).
2. **Lier le dépôt et créer la base** (le « script SQL » est l'ensemble des
   migrations de `supabase/migrations/`, appliquées dans l'ordre) :

   ```
   npx supabase login
   npx supabase link --project-ref <ref du projet>
   npx supabase db push
   ```

3. **Secrets des fonctions** :

   ```
   npx supabase secrets set RATE_LIMIT_SALT=<longue chaîne aléatoire> MONGUIDE_CONTACT=<URL ou e-mail de l'équipe>
   ```

   `MONGUIDE_CONTACT` est aussi affiché dans l'écran Confidentialité.
   Facultatifs : `OVERPASS_URL` (source de secours des lieux OSM,
   désactivée par défaut : voir « Lieux OpenStreetMap » ; l'instance
   overpass-api.de refuse les requêtes venant de Supabase) et `PHOTON_URL`
   (instance Photon dédiée en cas de diffusion large).
   Relecture du planning par une IA : la clé du fournisseur choisi dans
   `app_config` (`AI_API_KEY_MISTRAL`, `AI_API_KEY_GROQ`,
   `AI_API_KEY_OPENROUTER` ou `AI_API_KEY_GEMINI`) ; sans clé, le planning
   est livré sans relecture (voir docs/ai-review.md).

   Facultatifs : lien « Voir sur Instagram » des étapes
   (`docs/api.md`, fonction `instagram-places`) : `INSTAGRAM_AGENT_URL`
   (adresse de base de l'agent Instagram) et `INSTAGRAM_AGENT_API_KEY` (sa clé
   d'API, en lecture seule). Secrets Supabase de Mon guide uniquement, jamais
   dans l'application ; sans eux, ou si l'agent est en panne, aucun lien et
   aucune erreur.

4. **Déployer les fonctions**, dont `delete-account` (suppression du compte
   et, en cascade, de ses séjours ; seule fonction qui utilise la clé
   `service_role`, fournie par Supabase côté serveur) :

   ```
   npx supabase functions deploy --use-api
   ```

5. **Activer la connexion par code reçu par e-mail** (Authentication >
   Sign In / Providers > Email) :
   - activer le fournisseur Email ;
   - « Email OTP Length » : **6** (valeur de `rules.auth.otpLength`) ;
   - Authentication > Emails > Templates : dans « Magic Link » et
     « Confirm signup », afficher le code avec `{{ .Token }}` (pas de lien) ;
   - configurer un serveur SMTP (Authentication > Emails > SMTP Settings) :
     le serveur intégré de Supabase est très limité et n'envoie qu'aux
     adresses de l'équipe.

6. **Tâche hebdomadaire des prix des carburants** (fuel-eu-refresh) : créer
   deux secrets Vault depuis le SQL Editor (jamais dans le dépôt) :

   ```sql
   select vault.create_secret('https://<ref>.supabase.co', 'monguide_project_url');
   select vault.create_secret('<clé service_role>', 'monguide_service_role_key');
   ```

7. **GitHub** (Settings > Secrets and variables > Actions) :
   - serveur : `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`,
     `SUPABASE_DB_PASSWORD` — chaque push sur `main` qui modifie `supabase/`
     lance les tests, applique les migrations et déploie les fonctions
     (`.github/workflows/deploy-server.yml`) ;
   - application : `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` ;
   - tuiles de lieux OSM : `SUPABASE_S3_ACCESS_KEY_ID`,
     `SUPABASE_S3_SECRET_ACCESS_KEY` (clés S3 du stockage, Project Settings >
     Storage), pour `.github/workflows/osm-tiles.yml` (`docs/osm-tiles.md`).

Toute évolution de la base passe par une migration SQL dans
`supabase/migrations/` (jamais de modification manuelle dans le tableau de
bord), sauf les valeurs de `app_config`, faites pour être modifiées en direct
(voir `docs/api.md`).

### Droits d'accès aux tables

À partir du 30 octobre 2026, Supabase ne donne plus automatiquement de droits
aux rôles de l'API (`anon`, `authenticated`, `service_role`) sur les
nouvelles tables du schéma `public`. `supabase/config.toml` applique déjà
cette règle en local et en CI (`auto_expose_new_tables = false`).

**Règle** : toute migration qui crée une table contient, dans le même
fichier :

1. `alter table ... enable row level security;`
2. ses politiques RLS (aucune si seules les Edge Functions y accèdent) ;
3. ses GRANT, au plus juste :
   - `anon` : rien, sauf ce qui doit être lu sans connexion (aucune table
     aujourd'hui) ;
   - `authenticated` : uniquement les opérations faites par l'application,
     colonne par colonne si besoin (`grant update (col) ...`) ; rien sur une
     table écrite seulement par une fonction serveur ;
   - `service_role` : `select, insert, update, delete` (et
     `usage, select` sur sa séquence éventuelle).

Une nouvelle fonction SQL commence par
`revoke all on function ... from public, anon, authenticated, service_role;`,
puis accorde `execute` au seul rôle qui l'appelle (`service_role` pour les
Edge Functions, `authenticated` pour une fonction utilisée par une politique ;
personne pour un déclencheur ou une tâche pg_cron). Une vue est créée
`with (security_invoker = true)`.

Les droits de tous les objets existants sont écrits dans
`supabase/migrations/20261023100000_explicit_grants.sql`. Le test
`supabase/tests/database/grants.test.sql` (job `db-tests` de
`deploy-server.yml`) échoue si une table n'a pas la RLS ou pas de GRANT
explicite pour `service_role`, si `anon` a un droit quelconque, ou si
`authenticated` accède à une table ou une fonction hors de la liste prévue.
Ajouter une table lue par l'application, c'est donc aussi mettre à jour
cette liste dans le test.

`authenticated` garde `insert, update` sur `trips` pour l'application 1.1.0
(upsert direct, politiques `trips_*_legacy`) : à retirer, avec ces
politiques, quand `minAppVersion` passera à 1.2.0.

Développement local du serveur (facultatif, Docker requis) :

```
npx supabase start
npx supabase functions serve
```

### Ajouter un événement de saison

Les marchés de Noël, illuminations et festivals sont saisis à la main dans
la table `seasonal_events` : aucune nouvelle version de l'application, et
aucune date inventée (un événement n'est proposé que s'il est dans la table).
La fonction `generate` lit la table à chaque génération : un événement
ajouté, modifié ou supprimé compte dès le séjour suivant (les séjours déjà
générés ne changent pas).

Un événement est proposé si le séjour tombe entre ses dates et qu'il est à
moins du rayon d'exploration de la destination (ou d'un hébergement), une
seule fois par séjour, le premier jour où il a lieu : en fin de journée
(visite du soir) pour un marché de Noël ou des illuminations, l'après-midi
pour un festival. Ses horaires, s'ils sont saisis, sont respectés.

Dans le tableau de bord Supabase, **SQL Editor** :

```sql
insert into public.seasonal_events (name, city, lat, lon, start_date, end_date, opening_hours, type, duration_min, url)
values ('Plaisirs d''Hiver', 'Bruxelles', 50.8467, 4.3525, '2026-11-27', '2027-01-04',
        'Mo-Su 12:00-22:00', 'christmas_market', 75, 'https://www.plaisirsdhiver.be');
```

| Colonne | Contenu |
|---|---|
| `name`, `city` | nom affiché, ville (1 à 120 et 1 à 80 caractères) |
| `lat`, `lon` | position (point central de l'événement) |
| `start_date`, `end_date` | premier et dernier jour, inclus (`end_date ≥ start_date`) |
| `opening_hours` | facultatif, syntaxe OpenStreetMap (`Mo-Su 12:00-22:00`, `Fr-Su 17:00-23:00`) ; vide = horaires inconnus |
| `type` | `christmas_market`, `illuminations` ou `festival` |
| `duration_min` | durée de visite proposée, 10 à 480 minutes (60 par défaut) |
| `url` | facultatif, site de l'événement |

Retirer un événement : `delete from public.seasonal_events where name = 'Plaisirs d''Hiver';`
(ou **Table Editor**, table `seasonal_events`). La table est interne :
seules les Edge Functions y accèdent (RLS sans règle, droits pour
`service_role` seulement).

## Séjours partagés : charge et offre gratuite de Supabase

Estimation du 2026-10-16 pour **1 000 séjours partagés actifs**. Limites de
l'offre gratuite relevées le même jour (sources tierces, à vérifier sur
<https://supabase.com/pricing>).

Hypothèses :
- 3 participants par séjour, soit 3 000 comptes ;
- séjour utilisé 20 jours dans le mois ;
- 10 envois par jour et par séjour : les modifications rapprochées partent en un
  seul appel (`sync.debounceMs`, 1,5 s) ;
- un autre participant a le planning ouvert au moment de l'envoi ;
- séjour de 3 jours : 4 Ko mesurés sur un séjour généré par les tests, 30 Ko
  retenus pour un vrai séjour (photos, horaires, adresses).

| Ressource | Ce qui la consomme | Estimation par mois | Offre gratuite | Seuil |
|---|---|---|---|---|
| Connexions Realtime simultanées | une par appareil dont le planning d'un séjour partagé est **ouvert au premier plan** (fermée en arrière-plan, `services/liveTrip.js`) | pointe de 3 % des 3 000 comptes : **~90** | 200 | **~2 200 séjours** actifs à cette proportion ; 200 plannings partagés ouverts en même temps |
| Messages Realtime | une ligne `trip_changes` par envoi, reçue par chaque participant ouvert dessus | 1 000 × 20 × 10 × 1 = **200 000** | 2 millions | ~10 000 séjours |
| Appels de fonctions Edge | `trip-apply-ops` (200 000) ; à chaque ouverture, `config`, `trip-invites-claim`, météo et lieux (~360 000 pour 2 ouvertures par jour) | **~560 000** | 500 000 | **~850 séjours** : limite atteinte la première |
| Sortie de données (egress) | réponse de `trip-apply-ops` (séjour complet) et relecture du séjour par l'autre participant | 200 000 × 2 × 30 Ko ≈ **12 Go** brut, ~3 Go compressé | 5 Go | ~1 600 séjours compressés ; à mesurer |
| Taille de la base | séjours (~30 Mo), `trip_changes` (200 lignes par séjour, ~80 Mo), `trip_applied_ops` (30 jours, ~70 Mo) | **~200 Mo** | 500 Mo | ~2 500 séjours |
| Comptes actifs (MAU) | comptes connectés | 3 000 | 50 000 | — |

Au-delà de 200 connexions, le direct ne s'établit plus pour les nouveaux
appareils : ils voient les modifications des autres à la prochaine
synchronisation, et rien n'est perdu. Les appels au-delà du quota sont
facturés en Pro, qui coûte 25 $ par mois : 2 millions d'appels, 500 connexions
Realtime, 5 millions de messages et 250 Go de sortie de données.
Il faut passer en Pro **avant ~800 séjours partagés actifs**, ou dès que
l'usage d'un mois dépasse 80 % de l'un des quotas.

Mesures à faire dans le tableau de bord (Reports, Usage) et en SQL :

```sql
-- Taille réelle d'un séjour (octets, compressés par Postgres)
select avg(pg_column_size(planning) + pg_column_size(params))::int from public.trips where not deleted;
-- Séjours partagés actifs ce mois-ci
select count(distinct trip_id) from public.trip_changes where created_at > now() - interval '30 days'
  and trip_id in (select trip_id from public.trip_members group by trip_id having count(*) > 1);
-- Envois par jour
select date_trunc('day', created_at) d, count(*) from public.trip_changes group by 1 order by 1 desc limit 14;
```

## API et données utilisées

Toutes les API externes sont appelées par le serveur (module
`_shared/http.js`), sauf les tuiles de carte et les miniatures des photos
(`https://upload.wikimedia.org/`, seul autre domaine chargé directement par
l'application). Les conditions marquées « à
vérifier » doivent être confirmées avant une diffusion publique, et a
fortiori commerciale.

| Source | Usage | Licence et conditions |
|---|---|---|
| OpenStreetMap (extraits Geofabrik) | lieux (parcs, restaurants, marchés, petit patrimoine), importés chaque mois dans des tuiles (voir « Lieux OpenStreetMap ») | données ODbL 1.0, « © contributeurs OpenStreetMap » ; extraits Geofabrik : un téléchargement par pays et par mois, User-Agent identifié |
| Tuiles tile.openstreetmap.org | fond de carte | ODbL ; politique d'usage de la fondation OSM : pas d'usage intensif, prévoir un fournisseur de tuiles pour une diffusion large |
| Photon (komoot) | recherche d'adresses et de communes | données OpenStreetMap, ODbL 1.0 ; instance publique à usage raisonnable |
| Géoplateforme de l'IGN (géocodage) | secours de Photon pour la France (communes, adresses) | Base Adresse Nationale, Licence Ouverte (Etalab) ; sans clé |
| Open-Meteo | prévisions météo ; secours de Photon pour la recherche de communes de tous les pays (géocodage, données GeoNames CC BY 4.0) | données CC BY 4.0 ; API gratuite pour un usage **non commercial** (abonnement payant sinon) |
| Wikidata | patrimoine et musées hors de France ; identifiant et photo principale (P18) des lieux et des villes | CC0 1.0 |
| Wikimedia Commons | photos des lieux et des destinations (miniatures) | licence propre à chaque photo, seules CC0, domaine public, CC BY et CC BY-SA sont retenues ; auteur et licence affichés avec chaque photo |
| Ministère de la Culture (Mérimée, Muséofile), via data.gouv.fr | monuments historiques et musées en France | Licence Ouverte (Etalab) 2.0 |
| INAO (aires AOC/AOP), via data.gouv.fr | produits du terroir en France | Licence Ouverte (Etalab) 2.0 |
| Prix des carburants (ministère de l'Économie), via data.gouv.fr | prix en France | Licence Ouverte (Etalab) 2.0 |
| geo.api.gouv.fr | découpage administratif (départements) | Licence Ouverte (Etalab) 2.0 |
| Nager.Date | jours fériés | code sous licence MIT ; conditions d'usage de l'API publique **à vérifier** |
| Bulletin pétrolier (Weekly Oil Bulletin, Commission européenne) | prix des carburants dans l'UE | réutilisation selon la décision 2011/833/UE ; conditions **à vérifier** |
| Banque centrale européenne | taux de change de référence | réutilisation avec mention de la source ; conditions **à vérifier** |
| ADEME, Base Carbone® | facteurs d'émission | conditions d'utilisation de la Base Carbone **à vérifier** (licence indiquée dans l'application : Licence Ouverte) |
| Ember, Yearly electricity data | intensité carbone de l'électricité par pays | CC BY 4.0 |

Les mêmes sources, adaptées au pays et au mode de déplacement, sont citées
dans l'export PDF de chaque séjour
(`supabase/functions/_shared/domain/config/dataSources.js`).

Police de l'export PDF : DejaVu Sans (licence Bitstream Vera et domaine
public pour les modifications DejaVu), choisie pour couvrir toutes les
langues des pays pris en charge (latin étendu, grec, cyrillique).

## Photos, illustrations et affichage

### Photos : sources et licences

- Source unique : Wikimedia Commons, par la photo principale (propriété
  P18) de l'élément Wikidata du lieu ou de la ville. Les lieux Mérimée et
  Muséofile retrouvent leur élément par leur référence (P380, P539) ; la
  ville, par une recherche Wikidata contrôlée par la distance (Photon ne
  fournit pas l'identifiant). Détail : fonction `images`, `docs/api.md`.
- Licences retenues : domaine public, CC0, CC BY et CC BY-SA (toutes
  versions). Toute autre licence, ou une CC BY sans auteur connu : pas de
  photo, l'illustration de la catégorie est affichée à la place.
- Crédit toujours accessible : « Photo : Auteur · Licence · Source », avec
  les liens vers la licence et la page Commons ; en clair sur les cartes
  d'étape et les fiches de lieu, derrière un bouton « i » (48 px) sur les
  grandes photos. Une photo sans crédit n'est jamais affichée
  (`isPlaceImage`, `model.js`).
- Photos décrites pour TalkBack par le nom du lieu (« Photo : Musée Paul
  Dini ») ; les illustrations sont décoratives (ignorées).
- Hors ligne : les photos d'un séjour sont enregistrées sur le téléphone à
  son ouverture (5 Mo au plus par séjour, les plus petites d'abord) et
  supprimées avec lui.

### Ajouter une illustration

Les illustrations sont des composants React SVG dans `src/illustrations/`
(vitrine : page `/debug/illustrations`).

1. Dessin à plat, formes simples, **aucun texte** dans l'image.
2. **3 à 5 couleurs**, toutes prises dans `src/illustrations/palette.js`
   (couleurs du design system) ; fond compris.
3. Format : vignette carrée `0 0 96 96` (catégorie de lieu, fond `sky`),
   large `0 0 320 180` (paysage), `0 0 240 180` (état vide) ou `0 0 320 240`
   (écran d'accueil).
4. L'enregistrer dans `ILLUSTRATIONS` (`src/illustrations/index.jsx`) avec
   son format ; une catégorie de lieu : aussi dans `BY_CATEGORY`.
5. Toujours décorative (le composant `Illustration` pose `aria-hidden`) : le
   sens est porté par le texte voisin.
6. Animation facultative : seulement les classes `ill-spin`, `ill-drift`,
   `ill-hop` (`index.css`), coupées avec les autres animations.
7. `npx vitest run src/illustrations` vérifie les points 1, 2 et 5 pour
   chaque illustration.

### Réglages d'affichage

Dans Réglages :

- **Affichage** : « Réduire les animations » (toutes les animations et
  les vibrations non essentielles sont coupées ; elles le sont aussi quand
  le téléphone le demande, réglage Android « Supprimer les animations ») et
  « Vibrations » (validation d'une étape, action importante, erreur).
- **Photos** : « Télécharger les images en Wi-Fi uniquement » (activé par
  défaut) : en données mobiles, les photos ne sont pas enregistrées pour le
  hors ligne et le planning l'explique.

Design system, contrastes et animations : `docs/design-system.md`.

### Mesures (2026-09-29)

| Mesure | Avant la refonte | Après | Écart | Objectif |
|---|---|---|---|---|
| APK debug (workflow `android.yml`) | 6,80 Mo (`506edb7`) | 6,98 Mo (`e2603ab`) | **+173 Ko** : police Fraunces 92 Ko, JavaScript 65 Ko (illustrations, animations, écrans), code Android 7 Ko (plugins réseau et vibrations), CSS 3 Ko | < 3 Mo |
| Données à l'ouverture d'un séjour de 3 jours avec photos, en données mobiles (« Wi-Fi uniquement ») | — | **0,70 Mo** : 7 photos 716 Ko, serveur 6 Ko | — | < 2 Mo |
| Même séjour en Wi-Fi, avec la copie hors ligne des photos | — | **0,71 Mo** (copie hors ligne : 7 photos, 702 Ko, reprises du cache) | — | < 2 Mo |

Méthode : APK des workflows avant et après la refonte, comparés fichier par
fichier ; données : séjour réel de 3 jours à Villefranche-sur-Saône
(9 lieux, 6 avec photo, plus la photo de la destination), les 3 journées
parcourues jusqu'en bas dans Chrome (écran de téléphone), octets reçus
d'Internet (serveur Mon guide et Wikimedia) comptés par le protocole de
débogage ; les fichiers de l'application sont dans l'APK et ne comptent pas.
Les miniatures demandées en 400 px sont servies en 500 px (largeurs
standard de Wikimedia), environ 100 Ko en moyenne (716 Ko pour 7 photos).

## Lieux OpenStreetMap (import mensuel)

Les restaurants, marchés, producteurs, parcs, espaces naturels et le petit
patrimoine viennent d'OpenStreetMap, importés une fois par mois dans des
fichiers statiques (tuiles) du bucket privé `osm-tiles`. Détails du format
et du workflow : `docs/osm-tiles.md`.

**Fonctionnement.** Le 3 de chaque mois (02:17 UTC), le workflow
`.github/workflows/osm-tiles.yml` télécharge l'extrait Geofabrik de chaque
pays configuré (somme MD5 vérifiée), le filtre avec osmium, produit les
tuiles (`scripts/osm-tiles`), les compare à la version en service, puis les
publie : tuiles, manifeste, et `current.json` en dernier. La fonction
`places` lit la version en service, avec les tuiles de tous les pays
importés qui touchent la zone de recherche (un seul exemplaire par lieu
aux frontières) ; la date des données de chaque pays s'affiche dans
« À propos et sources » et sur `/debug`. Durée pour la France : une
vingtaine de minutes, surtout le téléchargement (5 Go) ; 261 886 lieux,
1 811 tuiles, 7,8 Mo (version du 2026-09-24).

**Pays importés** (`scripts/osm-tiles/countries.json`) :

| Pays | Extrait Geofabrik | Premier import | Lieux | Tuiles | Taille (une version) |
|---|---|---|---:|---:|---:|
| France | `europe/france` | 2026-09-24 | 262 288 | 1 811 | 7,9 Mo |
| Belgique | `europe/belgium` | 2026-09-28 | 27 967 | 133 | 1,0 Mo |
| Luxembourg | `europe/luxembourg` | 2026-09-28 | 3 566 | 15 | 0,1 Mo |
| Grèce | `europe/greece` | 2026-10-01 | 27 364 | 606 | 1,1 Mo |
| Espagne (péninsule, Baléares, Ceuta, Melilla) | `europe/spain` | 2026-10-17 | 131 669 | 1 468 | 4,2 Mo |

Chiffres de la dernière version de chaque pays (Espagne : données du
2026-10-16 ; autres pays : 2026-10-02). Espace occupé avec deux versions par
pays : 23,1 Mo pour un plafond de 200 Mo. Canaries : extrait séparé
(`africa/canary-islands`), préparé mais désactivé dans `countries.json`.

**Relancer à la main.** GitHub > Actions > « Tuiles de lieux OSM » > Run
workflow. Paramètres : `pays` (`BE`, `BE,LU` ou `all` ; les pays non
demandés gardent leurs tuiles), `publier` (décoché : génération et
contrôles seulement), `verifier_determinisme`, et deux tests :
`tronquer_pays` (ex. `BE` : son contrôle doit échouer, les autres pays
sont publiés) et `plafond_mo` (ex. `1` : la publication doit être
bloquée). Dans le mois, l'extrait déjà téléchargé est réutilisé (cache),
conformément aux conditions de Geofabrik.

**Un pays a échoué : le relancer.** Les autres pays sont publiés ; lui
garde ses tuiles précédentes (ou reste non couvert s'il n'en avait pas), et
le lancement se termine en échec pour alerter. Le résumé donne, pour chaque
pays, son statut, sa date des données et sa taille, puis la raison de
l'échec. Selon la raison :
- téléchargement ou MD5 (Geofabrik indisponible, extrait en cours de
  mise à jour) : relancer le workflow avec `pays` = ce code seul, quelques
  heures plus tard ;
- génération (osmium, disque) : lire le journal de l'étape du pays, corriger,
  relancer ce pays seul ;
- catégorie ou total en baisse de plus de 20 % : vérifier sur taginfo
  Geofabrik si la baisse est réelle (nettoyage massif dans OSM) ; si oui,
  ajuster `CHECKS` dans `scripts/osm-tiles/config.js`, puis relancer ce pays
  seul ;
- seuil d'un premier import (`minRestaurants`) : vérifier le nombre de
  restaurants sur taginfo et corriger `minRestaurants`, puis relancer.

Dans le mois, la relance réutilise l'extrait filtré mis en cache (si le
téléchargement avait réussi).

**Suivre l'espace de stockage.** Chaque résumé d'import donne l'espace du
bucket après publication, à comparer au plafond : « Stockage après
publication : 23.4 Mo (plafond 200.0 Mo) » (valeurs d'exemple), et la taille de chaque pays.
L'espace compte la version en service et les dossiers gardés pour un retour
arrière (version précédente de chaque pays). Vue d'ensemble : tableau de
bord Supabase > Storage (ou la page Usage pour tout le projet, 1 Go
gratuit, À VÉRIFIER sur supabase.com/pricing). Si le plafond est dépassé,
rien n'est publié ; le message donne l'espace total après publication et
les pays les plus volumineux. Le plafond (`maxStorageMb` de
`scripts/osm-tiles/countries.json`, 200 Mo, soit 20 % du Go gratuit) se
relève en connaissance de cause, ou l'on retire un pays.

**Revenir à la version précédente.** Le bucket garde les deux dernières
versions. `current.json` indique la version en service et `previous` la
précédente. Pour revenir en arrière, remplacer `current.json` par
`{ "dataDate": "<previous>", "manifest": "<previous>/manifest.json", "previous": null }`
(tableau de bord Supabase > Storage > osm-tiles, ou
`aws s3 cp current.json s3://osm-tiles/current.json --endpoint-url https://<ref>.storage.supabase.co/storage/v1/s3`
avec les clés S3 du stockage). Les fonctions relisent `current.json` en
moins d'une heure (`osm.tiles.pointerTtlSec`), la configuration en 5
minutes ; le cache partagé des réponses change de clé avec la date des
données.

**Ajouter un pays.**
1. Configuration : ajouter une entrée à `scripts/osm-tiles/countries.json` :
   code ISO (le pays doit déjà être pris en charge par l'application,
   `config/countries.js`), extrait Geofabrik (ex. `europe/spain`, à vérifier
   dans `https://download.geofabrik.de/index-v1-nogeom.json`), langues
   locales à garder dans les noms, `heritageFallback: true` hors de France
   (monuments et musées pour le repli de Wikidata), et un `minRestaurants`
   prudent (environ 2/3 du nombre de restaurants dans taginfo), contrôlé au
   premier import seulement. Commiter et pousser.
2. Lancement manuel : GitHub > Actions > « Tuiles de lieux OSM » > Run
   workflow, `pays` = ce code ; les autres pays gardent leurs tuiles. Chaque
   pays est traité à part, depuis son propre extrait (disque de l'exécuteur :
   14 Go ; Allemagne et France, les plus gros, font environ 5 Go). Au-delà
   d'une dizaine de Go d'extraits, prévoir un job par pays (durée maximale
   du job : 180 min).
3. Contrôles : dans le résumé du lancement, le pays est « mis à jour »,
   avec un nombre de lieux par catégorie plausible, et l'espace de stockage
   reste sous le plafond. Puis dans l'application : « À propos et sources »
   liste le pays avec sa date des données (après le délai de la
   configuration, 5 minutes, et du pointeur, `osm.tiles.pointerTtlSec`) ;
   sur `/debug`, les lieux d'une ville du pays montrent la source `osm` avec
   ce pays, sa date et ses tuiles lues ; une ville frontalière montre les
   deux pays, sans doublon.

Tant qu'un pays n'est pas importé, ses séjours sont générés sans ces
lieux, avec l'avertissement « Lieux locaux non disponibles pour ce pays » ;
une zone de recherche qui déborde sur lui (ville frontalière d'un pays
importé) donne « Les lieux situés en Allemagne ne sont pas encore
disponibles », avec les lieux des pays importés.

**Retirer un pays.** Retirer son entrée de `scripts/osm-tiles/countries.json`,
pousser, puis lancer le workflow (`pays` = un pays restant, ou `all`) : le
nouveau manifeste ne le contient plus (statut « retiré » dans le résumé),
ses lieux ne sont plus servis, et ses fichiers sont supprimés au lancement
suivant (ils restent un mois pour un retour arrière). Le pays reste pris en
charge par l'application, sans lieux OSM.

**Format des tuiles : v2, lecture du v1 à retirer.** Les tuiles sont
générées au format v2 (variantes de noms `names`, code pays `cc` :
`docs/osm-tiles.md`). La fonction `places` lit encore le v1, le temps que
tous les pays importés soient regénérés. **Tâche :** quand le manifeste en
service n'a plus aucun pays sans `"format": 2`, retirer la branche v1 de
`normalizeTile` (`supabase/functions/_shared/services/osmTiles.js`), ses
tests et la section « Format v1 » de `docs/osm-tiles.md`.

**Source de secours : Overpass (désactivée).** Le réglage `osm.source`
(`app_config`, clé `osm.source`) vaut `"tiles"` par défaut. `"overpass"`
rétablit l'ancienne requête Overpass (`_shared/services/osm.js`), à condition
de disposer d'une instance qui accepte les requêtes de Supabase (secret
`OVERPASS_URL`) : overpass-api.de les refuse (406, User-Agent modifié par
Supabase), et les instances publiques ne tiennent pas la charge (1 requête
sur 8 aboutie le 2026-09-25). `"off"` coupe les lieux OSM et le repli du
patrimoine.

**Licence ODbL (À VÉRIFIER avec un juriste avant une diffusion large).**
Les tuiles sont une base de données dérivée d'OpenStreetMap (sélection et
transformation), et les séjours, l'export PDF et les écrans sont des
« œuvres produites » (Produced Works) à partir de cette base. Obligations
et réponses :

| Obligation (ODbL 1.0) | Réponse dans Mon guide |
|---|---|
| Mentionner la source dans toute œuvre produite (§ 4.3) : « © contributeurs OpenStreetMap », licence ODbL, lien | écran « À propos et sources » (avec la date des données et un lien vers la licence), fiche des restaurants, export PDF (`dataSources.js`) |
| Base dérivée utilisée publiquement : la proposer sous ODbL, ou proposer la méthode qui permet de la refaire (§ 4.4 et 4.6) | le dépôt est public : `scripts/osm-tiles` (filtre, conversion) et `docs/osm-tiles.md` décrivent entièrement la méthode ; à défaut d'un dépôt public, publier les tuiles ou ce script sous ODbL |
| Ne pas restreindre l'accès par des mesures techniques sans en fournir une copie libre (§ 4.7) | le bucket est privé (coût de bande passante), mais la méthode publique permet de refaire la base ; **à vérifier** si une copie téléchargeable doit aussi être proposée |
| Garder la licence ODbL sur la base dérivée (partage à l'identique, § 4.4) | les tuiles ne sont jamais proposées sous une autre licence |

Références : texte de l'ODbL 1.0 (opendatacommons.org), page
openstreetmap.org/copyright, et les recommandations de la fondation OSM
(osmfoundation.org/wiki/Licence/Community_Guidelines), notamment sur les
œuvres produites et les bases dérivées.

## Export PDF

Depuis l'onglet Planning, « Exporter en PDF » : titre, dates, planning jour
par jour (étapes personnelles et hébergements compris), bilan carbone et
sources des données, dans la langue de l'interface. Les adresses des
hébergements et des étapes personnelles sont masquées, sauf si
« Inclure les adresses personnelles » est coché. Généré avec jsPDF (sans
`window.print`) ; sur Android, le fichier est enregistré dans le cache de
l'application puis proposé au partage ; sur le web, il est téléchargé.

## Relecture du planning par l'assistant IA

Détails : docs/ai-review.md. Désactivée par défaut (`ai.enabled` false) tant
que les seuils d'activation ne sont pas atteints ; ensuite, ouverte
progressivement (`ai.rolloutPercent`, 10 % par défaut) :

```sql
insert into public.app_config (key, value) values ('ai', '{"enabled": true, "rolloutPercent": 10}')
  on conflict (key) do update set value = excluded.value;
```

### Évaluation (12 séjours types)

```
AI_API_KEY_MISTRAL=<clé> node --use-system-ca scripts/ai-eval/run.mjs
```

Le script lit le fournisseur et le modèle dans `app_config` en production
(changer `ai.provider` / `ai.model` suffit, sans modifier le code), génère
chaque séjour type (`scripts/ai-eval/fixtures.js` : villes et villages,
France et étranger, profils, envies, pluie) avec et sans relecture, et
remplace le tableau ci-dessous. Seuils d'activation : moins de 30 %
d'opérations rejetées, aucun séjour dégradé, durée médiane de relecture
sous 6 s, toutes les relectures abouties.

<!-- ai-eval:start -->
Pas encore d'évaluation réelle : elle demande la clé d'API du fournisseur
choisi (commande ci-dessus). Sans clé, le script tourne mais toutes les
relectures sont sautées et ce tableau n'est pas modifié.
<!-- ai-eval:end -->

### Compteurs en production

Table `ai_review_stats` (sans contenu ni identifiant) et vue
`ai_review_rates` : relectures tentées, appliquées, sans changement,
sautées (par raison), opérations rejetées, retours à la version d'origine,
tranches de durée. Consultation : tableau de bord Supabase, SQL
`select * from ai_review_rates order by day desc;`.