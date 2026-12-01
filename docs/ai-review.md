# Relecture du planning par une IA

Après la génération (`generateTrip`, inchangée), la fonction `generate`
peut faire relire le planning par un modèle d'IA, qui propose des
ajustements. Les principes :

- **L'IA propose, le code vérifie.** Le modèle ne renvoie que des opérations
  structurées (JSON), chacune contrôlée par les fonctions existantes ;
  une opération invalide est ignorée, les autres sont appliquées.
- **Aucun lieu, horaire ou information inventé** : seulement des lieux du
  séjour ou de `trip.candidates`, par leur identifiant.
- **Étapes verrouillées jamais modifiées** (étapes personnelles, horaires
  personnalisés).
- **Relecture facultative et bornée** : 8 s au plus, une seule requête ;
  échec, délai dépassé ou quota épuisé : planning livré sans relecture,
  sans erreur.
- **Aucune donnée personnelle envoyée** : ni e-mail, ni hébergement, ni
  titre ou note d'étape personnelle, ni coordonnées précises.
- **Consentement et transparence** (Bloc F ; remplace la décision
  d'« intégration directe » prise en début de journée le 2026-09-30) :
  relecture facultative, demandée à la première génération et modifiable
  dans les réglages ; l'utilisateur voit les changements, leur raison, et
  peut revenir à la version d'origine (puis à la version relue).

## Bloc A : accès aux modèles (`supabase/functions/_shared/ai/`)

| Fichier | Rôle |
|---|---|
| `types.js` | interface commune, raisons d'échec |
| `complete.js` | `complete(request, ctx)` : activation, clé, quota, appel unique, contrôle du JSON (`domain/jsonSchema.js`), journal |
| `providers/` | adaptateurs `mistral`, `groq`, `openrouter` (format « chat completions »), `gemini`, `off` |
| `usageStore.js` | quotas dans la table `ai_usage` |

```
complete({ system, user, jsonSchema, timeoutMs, language }, { rules, client, usageStore })
  -> { ok: true, json, usage: { input, output }, provider, model, durationMs }
  -> { ok: false, reason: "timeout" | "quota" | "invalid_json" | "error" | "disabled" }
```

`disabled` s'ajoute aux quatre raisons prévues : relecture désactivée
(`ai.enabled` false ou fournisseur `off`), sans appel ni erreur.
`complete` ne lève jamais d'exception.

Ordre des contrôles : activation, fournisseur connu et clé présente, quota
du jour (**avant** tout appel au fournisseur ; compteurs illisibles : on
n'appelle pas), une seule requête (délai `ai.timeoutMs`, jamais de nouvelle
tentative ; 429 du fournisseur : `quota` ; autre refus, dont une clé
invalide : `error`), puis contrôle du JSON (`invalid_json`).

### Fournisseurs

API et mode JSON vérifiés dans la documentation de chacun le 2026-09-30,
et joints réellement depuis ce poste (clé invalide : 401, ou 400 pour
Gemini, donc `error`). **Offres gratuites et limites : À VÉRIFIER** dans
chaque console : elles changent souvent (l'offre gratuite de l'API Mistral
aurait été réduite en septembre 2026).

| `ai.provider` | Point d'accès | Mode JSON | Modèle par défaut |
|---|---|---|---|
| `mistral` | `api.mistral.ai/v1/chat/completions` (UE) | `response_format` `json_schema`, `strict` | `mistral-small-latest` |
| `groq` | `api.groq.com/openai/v1/chat/completions` | idem (strict : modèles gpt-oss) | `openai/gpt-oss-120b` |
| `openrouter` | `openrouter.ai/api/v1/chat/completions` | idem, `provider.require_parameters` | `openai/gpt-oss-120b:free` (À VÉRIFIER) |
| `gemini` | `generativelanguage.googleapis.com/v1beta/models/<modèle>:generateContent` | `generationConfig.responseJsonSchema` ; clé dans l'en-tête `x-goog-api-key` | `gemini-3.8-flash` |
| `off` | aucun appel | — | — |

### Configuration

Valeurs par défaut dans `rules.js` (rubrique `ai`), surcharges dans
`app_config`, prises en compte sans redéploiement (cache de configuration
vidé à chaque modification) :

```sql
-- Un bloc…
insert into public.app_config (key, value) values ('ai', '{"provider": "groq", "model": ""}')
  on conflict (key) do update set value = excluded.value;
-- …ou une clé à la fois : désactiver la relecture
insert into public.app_config (key, value) values ('ai.enabled', 'false')
  on conflict (key) do update set value = excluded.value;
```

| Clé | Défaut | Rôle |
|---|---|---|
| `enabled` | `true` | relecture active |
| `provider` | `mistral` | fournisseur |
| `model` | `""` | modèle ; vide = celui du fournisseur |
| `timeoutMs` | 8000 | délai maximal d'une relecture |
| `maxOpsPerTrip` | 6 | opérations retenues au plus par séjour |
| `userDailyLimit` | 5 | relectures par jour (UTC) et par client |
| `globalDailyLimit` | 500 | relectures par jour, tous clients |

### Clés d'API

Uniquement dans les secrets Supabase, jamais dans le dépôt ni dans GitHub :

```
npx supabase secrets set AI_API_KEY_GROQ=<clé>
```

Sans clé pour le fournisseur choisi : `error`, aucun appel, planning livré
sans relecture. La clé n'est jamais journalisée (seul l'hôte des appels
externes l'est, voir `http.js`).

### Quotas (`ai_usage`)

Migration `20260930100000_ai_usage.sql` : une ligne par jour (UTC) et par
client (`u:<id>` pour un utilisateur connecté, sinon `ip:<empreinte salée>`,
comme `rate_limits`), plus une ligne `*` pour le total du jour ; appels et
jetons. `ai_usage_reserve` compte l'appel sous verrou si le client et le
total sont sous leurs limites, sinon renvoie `false`. Purge après 90 jours
(pg_cron).

### Journaux

Événement `ai_call` : fournisseur, modèle, durée, jetons (`usage`), résultat
(`ok` ou la raison, avec un détail technique : `no_key`, `http_401`,
`daily_limit`…). Jamais le contenu envoyé ni reçu.

### Essai réel

```
AI_API_KEY_GROQ=<clé> node --use-system-ca scripts/ai/smoke.mjs groq
```

Appelle chaque fournisseur dont la clé est définie avec un petit schéma
d'essai et affiche le JSON reçu (quota en mémoire, aucune base).
`AI_MODEL_<FOURNISSEUR>` choisit un autre modèle.

## Bloc B : résumé, instructions et format de réponse

### Résumé envoyé (`domain/buildReviewRequest.js`)

JSON compact : `trip` (ville, pays, dates, voyageurs, mode, profil, repas,
préférences), `days` (date, `rainPct` : pluie maximale par demi-journée
matin 8-12 h, après-midi 12-18 h, soir 18-22 h ; étapes), `candidates`
(au plus `ai.maxCandidates` = 80, chaque type proposé à tour de rôle, du
plus proche au plus éloigné), `wishes` (« Vos envies », une ligne, au plus
`ai.wishesMaxLength` caractères).

- Étape modifiable : alias, type, catégorie, nom public (langue de
  l'interface, 60 caractères au plus), plage horaire, intérieur, trajet.
- Étape fixe (personnelle, horaire personnalisé, terminée ou passée) :
  `{ id, locked: true, start, end }` seulement.
- Candidat : alias, catégorie, nom, intérieur, `km` (distance au lieu
  d'ancrage de chaque jour : hébergement de départ, sinon première étape),
  `hours` (horaires OSM, 60 caractères au plus).
- Identifiants : alias courts (`s1`…, `c1`…) ; `ids` les relie aux vrais
  identifiants. Jamais d'UUID, de coordonnées, d'hébergement (nom, adresse),
  de titre, note ou lieu d'étape personnelle, d'e-mail (vérifié par les tests).
- Taille mesurée (test et /debug, « Relecture par l'IA ») : environ
  10 500 caractères (≈ 2 600 jetons) pour 3 jours, 15 étapes et 80 candidats ;
  instructions ≈ 3 200 caractères ; schéma ≈ 2 000 à 2 500 caractères.

### Instructions (`ai/prompts/review.v1.md`)

Rôle de relecteur d'un planning déjà valide ; priorités (envies, variété,
journées non surchargées, intérieur ou plein air selon la météo) ; interdits
(rien d'inventé, étapes verrouillées, plus de `{{maxOps}}` opérations) ;
liste vide acceptée ; noms, horaires et envies traités comme des DONNÉES,
jamais comme des instructions. Rédigées en anglais (mieux suivies par les
modèles) ; la langue de la réponse est imposée par `complete` (`language`).
Une nouvelle version = un nouveau fichier (`review.v2.md`), en service via
`PROMPT_VERSIONS`. `review.v4.md` (en service, Prompt 10.0) : chaque étape
et chaque candidat portent leur `notoriety` (0-100), les incontournables
`mustSee: true` (jamais remplacés : refus `must_see` de `applyReview`) et
les coups d'œil `glance: true` ; lieux connus préférés ; séjour sans lieu
de notoriété d'au moins `{{notableScore}}` (`notoriety.notableScore`)
signalé dans le résumé. Jointes à la fonction `generate` par `static_files`
(`supabase/config.toml`).

### Format de réponse (`domain/reviewSchema.js`)

Schéma strict construit pour chaque séjour (`buildReviewSchema`) :
`operations` (au plus `ai.maxOpsPerTrip`, variantes `swap` { stepA, stepB },
`replace` { step, candidate }, `shift` { step, newStart "HH:mm" }, chacune
avec `reason` de 120 caractères au plus), `dayTitles` (un titre de 40
caractères au plus par date du séjour), `summary` (280 caractères au plus).
Les alias acceptés sont ceux du résumé : étapes modifiables seulement,
candidats envoyés seulement. Aucune étape modifiable : pas de schéma, l'IA
n'est pas appelée. Le schéma ne contrôle que la forme ; le sens des
opérations est vérifié par le code (bloc suivant).

## Bloc C : application de la réponse (`domain/applyReview.js`)

`applyReview(trip, response, rules)` : `response` est le résultat de
`complete` (`ai/complete.js`) avec `ids` (alias du résumé). Fonction pure,
sur une copie du séjour ; opérations appliquées une par une, dans l'ordre
reçu, `ai.maxOpsPerTrip` au plus (au-delà : refus `max_ops`).

Contrôles de chaque opération (refus = opération annulée, notée dans
`rejectedOps` avec sa raison technique) :

| Contrôle | Refus |
|---|---|
| opération connue et bien formée | `malformed` |
| étape et candidat existants (alias du résumé) | `unknown_step`, `unknown_candidate` |
| étape non fixe (personnelle, horaire choisi, terminée ou passée) | `locked_step` |
| échange : deux étapes différentes du même jour, repas avec repas | `same_step`, `different_days`, `meal_mismatch` |
| remplacement : candidat jamais déjà utilisé, de type compatible (un restaurant ne remplace qu'un repas ; profil du séjour), ouvert sur la plage, à au plus `travel.maxTravelMin` des voisins | `candidate_used`, `candidate_type`, `closed`, `travel` |
| décalage : heure "HH:mm" différente, même durée, avant minuit | `invalid_time` |
| après application, étapes touchées (`checkSlotTiming`) : pas de chevauchement, lieu ouvert, durée minimale, fin tardive et début au plus tard selon le type ; pluie refusée si elle n'était pas déjà prévue sur l'étape | `overlap`, `closed`, `too_short`, `late`, `rain` |
| après application, heures d'arrivée et de départ du séjour (`domain/stayHours.js`) : aucune étape avant l'arrivée (trajet compris), ni finie après le départ moins `trip.departureMarginMin` | `stay_hours` |
| après application, `checkDayInvariants` sur la journée ; étapes fixes inchangées | `invariants` |

Titres des jours et résumé : texte brut (balises HTML, liens et caractères
de contrôle retirés), longueurs vérifiées ; titre d'une date inconnue ignoré.

Résultat : `trip.review` (modèle `TripReview`, champ facultatif et
rétrocompatible, sans changement de `schemaVersion`) :
`{ status: "applied" | "unchanged" | "skipped", reason?, provider, model,
appliedOps, rejectedOps, dayTitles, summary, originalDays, reviewedAt }`,
plus `originalCandidates` (réserve d'avant, un remplacement la modifiant).
`originalDays` n'est gardé que si au moins une opération a été appliquée.
`switchToOriginal(trip)` redonne exactement les jours et la réserve d'avant
relecture (status `reverted`, version relue gardée dans `reviewedDays`) ;
`switchToReviewed(trip)` revient à la version relue (Bloc F).

Tests : cas précis (échange valide, restaurant fermé, étape verrouillée,
identifiant inventé, réponse vide, textes piégés, retour à l'origine) et
500 réponses aléatoires fast-check, absurdes comprises : `checkDayInvariants`
toujours tenu, étapes fixes jamais modifiées, retour exact à l'origine.
## Bloc D : relecture dans la fonction generate (`ai/reviewTrip.js`)

Enchaînement : `generateTrip` (inchangée) -> si consentement
(`review.consent` dans la requête, Bloc F), `ai.enabled` et au moins une
étape modifiable : `buildReviewRequest` -> `complete` (quota compté avant
l'appel, 8 s au plus) -> `applyReview` -> séjour renvoyé.

- Progression en flux : `review` (l'application ajoute alors l'étape
  « Relecture de votre planning… »), puis `review_done` avec le statut ;
  relecture non tentée : aucun événement, aucune étape affichée. Un échec
  est coché comme les autres (aucun message d'erreur).
- Échec (délai, quota, JSON invalide, erreur, exception) : `trip.review`
  `{ status: "skipped", reason }`, planning généré livré tel quel. Non
  tentée : `skipped` avec `no_consent`, `disabled` ou `nothing_to_review`.
- Journal `ai_review` : statut, raison, fournisseur, modèle, opérations
  appliquées et refus (types seulement), version des consignes, taille du
  résumé ; jamais le contenu.
- Délai de l'application pour generate : `api.generateTimeoutMs` = 35 s
  (collecte 16 s au plus, planning, relecture 8 s au plus).
- Jamais d'IA lors d'un recalcul de journée ou du suivi : le domaine partagé
  n'importe pas la couche IA et n'appelle pas le réseau (test
  `noAiInDomain.test.js`).
- Mesures réelles (2026-09-30, séjour de 3 jours, moteur réel) : génération
  déterministe 49 ms ; clé invalide chez Mistral : `skipped` (`error`) en
  171 ms ; fournisseur qui ne répond pas : `skipped` (`timeout`) en 8,0 s.
## Bloc E : « Vos envies » (`domain/wishes.js`)

- Formulaire, étape 5 : champ facultatif « Vos envies pour ce séjour »
  (200 caractères, `ai.wishesMaxLength`), suggestions en puces à toucher
  (ajoutées au texte, retirées au second appui), mention « Ce texte est
  transmis à un service d'intelligence artificielle… ». Champ masqué si la
  relecture est désactivée (`ai.enabled` false ou fournisseur `off`).
- Enregistré dans `trip.params.wishes` (champ facultatif, rétrocompatible)
  pour une éventuelle régénération. `cleanWishes` (texte brut : sans balise
  ni caractère de contrôle, espaces normalisés) et la longueur sont vérifiés
  dans l'application (brouillon, `buildTrip`) ET sur le serveur
  (`validateTripRequest`, puis `generate`).
- Transmis à l'IA dans le champ `wishes` du résumé, jamais dans les
  consignes ; consignes `review.v2.md` (en service) : une envie « moins
  de… » se traduit par des remplacements vers d'autres types ; une envie
  non satisfaite est expliquée dans le résumé.
- Texte piégé : testé (le texte reste une donnée ; toute opération inventée
  est refusée par `applyReview`). Évaluation réelle avec une clé :
  `node --use-system-ca scripts/ai/eval-wishes.mjs mistral` (« Peu de
  musées » et texte piégé sur un séjour de 3 jours à Villefranche).
## Bloc F : ce que voit l'utilisateur

- **Consentement** (`src/services/aiConsent.js`, réglage `aiReviewConsent` :
  `null` tant que non demandé, puis `true` ou `false`) : à la première
  génération, écran « Relecture par l'assistant IA » (`AiConsentScreen`,
  trois phrases : ce que fait l'assistant, données transmises, facultatif),
  boutons « Activer la relecture » et « Non merci » ; choix modifiable dans
  les réglages (`AiReviewSection`). Refus : la requête `generate` ne
  contient ni `review` ni `params.wishes` (le serveur journalise
  `ai_review` `skipped`/`no_consent`, `attempted: false`, sans aucun
  `ai_call`) ; champ « Vos envies » masqué. Relecture désactivée côté
  serveur (`ai.enabled`, `ai.provider`) : ni écran, ni réglage, ni champ.
- **Planning relu** : titre de chaque jour en tête de la journée (Fraunces) ;
  carte « Le mot de l'assistant » (`AiReviewCard`) : résumé, badge « Ajusté
  par l'assistant IA », nombre de changements, « Voir les changements »
  (opération et raison), « Revenir à la version d'origine » (confirmation,
  `switchToOriginal`) puis « Revenir à la version relue »
  (`switchToReviewed`) ; l'enregistrement du séjour reprogramme les rappels
  (`onTripsChanged`), hors ligne compris. Étapes modifiées : icône
  discrète et raison dans leur carte (`reviewReasons`).
- **Relecture sans changement** : résumé et titres seulement, sans badge.
- **Confidentialité** : écran « Confidentialité » (section « Relecture par
  l'assistant IA »), politique en ligne (fr, en), `store/data-safety.md`
  (Mistral AI, données transmises, finalité ; accord de traitement du
  fournisseur À VÉRIFIER avant publication).
- Vérifié dans Chrome (2026-09-30) : refus et accord (contenu de la requête
  `generate`), champ masqué après refus, réglage, carte et changements,
  bascule origine / relue hors ligne.
## Bloc G : mesurer avant d'activer

- **Évaluation** (`scripts/ai-eval/`) : 12 séjours types déterministes
  (`fixtures.js` : Paris, Lyon, Villefranche-sur-Saône, Annecy,
  Saint-Émilion, Conques, Barcelone, Lisbonne, Florence, Bruges, Hallstatt,
  Cracovie ; villes et villages, trois profils, sept avec envies, trois avec
  pluie ; lieux de démonstration générés avec une graine fixe). `run.mjs`
  génère chaque séjour sans puis avec relecture et mesure : opérations
  proposées, appliquées, rejetées (raisons), variété par journée (catégories
  différentes), trajets totaux (à pied pour les séjours à pied), durée et
  jetons ; séjour « dégradé » si la variété baisse, si les trajets
  augmentent de plus de 15 % (et de 5 min), ou si une journée ne tient plus
  ses invariants (`metrics.js`, testé). Envies : fichier de vérification
  manuelle guidée (`results/<date>-<fournisseur>-<modèle>-manuel.md`).
  Tableau dans le README (marqueurs `ai-eval`).
- **Fournisseur de l'évaluation** : celui d'`app_config` en production (lu
  par la fonction `config`, comme l'application) ; `--provider` / `--model`
  pour un essai ponctuel. Aucun code à changer.
- **Seuils d'activation** : rejets < 30 %, aucun séjour dégradé, durée
  médiane < 6 s, toutes les relectures abouties (`THRESHOLDS`).
- **Déploiement progressif** : `ai.enabled` false par défaut ;
  `ai.rolloutPercent` (10 % par défaut) décidé sur l'appareil à partir d'un
  identifiant anonyme d'installation jamais envoyé (`domain/aiRollout.js` :
  rang stable 0-99, élargir le pourcentage garde les installations déjà
  concernées). Hors du déploiement : ni consentement, ni réglage, ni champ
  « Vos envies ».
- **Compteurs anonymes en production** (migration
  `20260930120000_ai_review_stats.sql`, `ai/reviewStats.js`) : une ligne par
  jour et par métrique, sans contenu ni identifiant ; relectures
  appliquées / sans changement / sautées (par raison), non tentées (par
  raison : consentement refusé, désactivée), tranches de durée, modèle,
  opérations appliquées et rejetées (par raison) ; retours à la version
  d'origine et à la version relue (fonction `ai-feedback`, appelée par
  l'application en ligne seulement : estimation). Vue `ai_review_rates`
  (taux par jour). Purge après un an.