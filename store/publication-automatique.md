# Publication automatique sur Google Play — Mon guide

## Faut-il publier une nouvelle version à chaque évolution ?

**Oui pour Android, non pour le web.** L'application Android est une
application Capacitor qui **embarque** son code (`capacitor.config.json` :
`webDir: dist`, aucune adresse `server.url`) : elle n'ouvre pas le site
déployé, contrairement à une TWA ou une PWA installée. Une évolution de `src/`
(par exemple le remplacement d'étape par un lieu de toute catégorie ou saisi
librement, version 1.5.0) n'arrive sur les téléphones Android qu'avec une
nouvelle version sur Google Play.

- **Version web** (iPhone, ordinateur, PWA installée) : rien à faire, elle est
  déployée par Cloudflare à chaque push sur `main` et le service worker propose
  « Mettre à jour ».
- **Serveur** (Supabase) : rien à faire, déployé à chaque push sur `main`.
- **Android (Google Play)** : une nouvelle version par évolution de
  l'application. C'est ce que ce document automatise.

## Ce que fait l'automatisation

Le modèle de workflow `store/workflows/release.yml` remplace
`.github/workflows/release.yml` (il en reprend tout le contenu) :

| Déclenchement | Ce qui se passe |
|---|---|
| Tag `vX.Y.Z` poussé | tests, build de l'App Bundle signé, envoi sur le **test interne** de Google Play, artefacts `.aab` et APK release comme avant |
| Actions > Release Google Play > Run workflow > `publier-en-test` | idem depuis la branche choisie (versionName = `version` de `package.json`) ; piste au choix : test interne (`internal`) ou test fermé (`alpha`) |
| … > `promouvoir` | la version testée (la plus récente, ou le versionCode indiqué) passe en **production** (ou en test fermé), sans nouveau build ; part des utilisateurs réglable (20 % par défaut, 100 % pour tout le monde) |
| … > `verifier-acces` | vérifie le compte de service et affiche le prochain versionCode, **sans rien publier** |

- Jamais à chaque commit, et jamais d'envoi direct en production : un nouvel
  App Bundle part toujours en test, puis il est promu.
- **versionCode** : plus grand versionCode connu de Google Play + 1, lu par
  l'API avant le build. Il augmente à chaque envoi, sans rien à saisir.
- **Notes de version** : blocs `notes:fr` et `notes:en` de `store/listing.md`
  (langues `fr-FR` et `en-US` de la fiche). Un avertissement apparaît si leur
  titre « (x.y.z) » ne correspond pas à la version envoyée.
- La logique est dans `scripts/play/` (testée par `npm test`) : un correctif
  futur ne demandera pas de toucher au workflow.
- Sécurité : les secrets ne sont lus que depuis les secrets GitHub du dépôt,
  passés en variables d'environnement aux seules étapes qui en ont besoin ;
  le JSON du compte de service n'est jamais écrit sur le disque ni affiché ;
  aucune action tierce ne reçoit de secret (code maison, sans dépendance).

## À faire une seule fois

Les étapes 1 à 3 prennent une quinzaine de minutes. L'application doit déjà
exister dans la Play Console avec au moins une version envoyée à la main
(c'est le cas depuis la 1.0.0 : l'API ne sait pas créer une application).

### 1. Compte de service Google Cloud

1. <https://console.cloud.google.com/> : créer un projet (ou choisir un projet
   existant), par exemple « mon-guide-publication ».
2. API et services > Bibliothèque : activer **Google Play Android Developer
   API**.
3. IAM et administration > Comptes de service > Créer un compte de service :
   nom `publication-play`, **aucun rôle** Google Cloud à ajouter.
4. Sur ce compte : Clés > Ajouter une clé > Créer une clé > **JSON**. Le
   fichier est téléchargé ; il sert à l'étape 3, puis le supprimer de
   l'ordinateur (en cas de perte, il suffit de créer une nouvelle clé).

### 2. Droits dans la Play Console

1. <https://play.google.com/console> > **Utilisateurs et autorisations** >
   Inviter des utilisateurs : adresse du compte de service
   (`publication-play@<projet>.iam.gserviceaccount.com`, visible dans le JSON,
   champ `client_email`).
2. Onglet **Autorisations des applications** : ajouter **Mon guide** seulement,
   avec :
   - « Afficher les informations sur l'application et télécharger des rapports
     groupés (lecture seule) » ;
   - « Publier en version de production, exclure des appareils et utiliser
     Play App Signing » ;
   - « Publier des applications dans les canaux de test » ;
   - « Gérer les canaux de test et modifier les listes de testeurs ».

   Aucun droit au niveau du compte (paiements, utilisateurs, finances).
3. Envoyer l'invitation (le compte de service n'a pas à l'accepter). Les droits
   peuvent mettre jusqu'à 24 h à s'appliquer.

### 3. Secret GitHub

Dépôt Monguide > Settings > Secrets and variables > Actions > **Repository
secrets** > New repository secret :

| Secret | Valeur | État |
|---|---|---|
| `PLAY_SERVICE_ACCOUNT_JSON` | contenu complet du fichier JSON de l'étape 1, collé tel quel | **à ajouter** |
| `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | keystore d'upload et ses mots de passe | déjà en place (releases 1.0.0 à 1.4.0) |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | URL et clé publique Supabase | déjà en place |

Secrets **du dépôt** (pas d'environnement GitHub ni de secret d'organisation).

### 4. Installer le workflow

Les agents ne peuvent pas modifier `.github/` : copier le modèle à la main, une
fois, **après** avoir ajouté le secret (sinon le prochain tag échouerait).

- Sur GitHub : ouvrir `.github/workflows/release.yml` > crayon (Edit), tout
  remplacer par le contenu de `store/workflows/release.yml`, Commit changes ;
- ou en local : `cp store/workflows/release.yml .github/workflows/release.yml`,
  commit et push.

### 5. Vérifier

Actions > Release Google Play > Run workflow > action `verifier-acces`. Le
journal doit afficher « Accès à com.monguide.app vérifié » et le prochain
versionCode. En cas d'échec, le message indique la cause (403 : API de
l'étape 1 non activée, ou droits de l'étape 2 absents ou pas encore
appliqués ; « Connexion du compte de service » refusée : clé JSON supprimée
ou mal collée).

## À chaque nouvelle version

1. Mettre à jour `version` dans `package.json` et les notes de version de
   `store/listing.md` (fait par l'agent développeur avec l'évolution).
2. Actions > Release Google Play > Run workflow sur `main`, action
   `publier-en-test` (ou pousser un tag `vX.Y.Z`) : la version arrive sur le
   **test interne**. L'installer depuis le Play Store sur un téléphone de test
   et faire la recette de `store/checklist.md`.
3. Run workflow, action `promouvoir` (de `internal` vers `production`,
   pourcentage 20) : envoyée à l'examen de Google, puis à 20 % des
   utilisateurs.
4. Quelques jours plus tard, sans problème signalé : `promouvoir` à nouveau,
   même versionCode (ou vide), pourcentage 100.

Restent manuels dans la Play Console, quand ils changent : fiche et captures,
« Sécurité des données », déclarations de contenu.

## En cas de problème

- Envoi refusé (HTTP 400) : vérifier dans la Play Console (Explorateur
  d'App Bundles) le plus grand versionCode ; le workflow le relit sur Google
  Play à chaque exécution, et une relance suffit si un autre envoi a eu lieu
  entre-temps. Autres causes : notes de version dans une langue absente de
  la fiche, ou fiche incomplète.
- Une version promue pose problème : dans la Play Console, Production >
  « Interrompre le déploiement », puis publier un correctif par les étapes 2
  et 3.
- Pour publier sans l'API (secours) : l'artefact `mon-guide-X.Y.Z-aab` du run
  se téléverse toujours à la main dans la Play Console.
