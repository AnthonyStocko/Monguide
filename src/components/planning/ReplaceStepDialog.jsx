import { useEffect, useState } from 'react';
import { BadgeCheck, MapPin, PenLine, Search } from 'lucide-react';
import { m } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { distanceKm } from '@domain/geo.js';
import { alternativesFor, customPlaceError, REPLACE_FILTERS } from '@domain/replaceStep.js';
import { useOnlineStatus } from '../../hooks/useOnlineStatus.js';
import { useFormat } from '../../i18n/useFormat.js';
import { usePlaceName } from '../../i18n/usePlaceName.js';
import { getPlaces } from '../../services/dataApi.js';
import { photosForPlaces } from '../../services/tripImages.js';
import Illustration, { illustrationForCategory } from '../../illustrations/index.jsx';
import LodgingPicker from '../trip-form/LodgingPicker.jsx';
import Badge from '../ui/Badge.jsx';
import Button from '../ui/Button.jsx';
import Chip from '../ui/Chip.jsx';
import Dialog from '../ui/Dialog.jsx';
import FieldError from '../ui/FieldError.jsx';
import ReviewLinks from './ReviewLinks.jsx';
import { usePhoto } from '../ui/Photo.jsx';
import { cascadeProps, useFirstShow, useMotionAllowed } from '../../ui/motion.js';
import { freeLabelKey } from '../../utils/freeLabel.js';

/**
 * Candidat : vignette (photo, crédit derrière le bouton "i" affiché sous la
 * ligne, sinon illustration de sa catégorie) à côté du bouton de choix ;
 * lien « Avis » sous un restaurant.
 */
function Candidate({ place, image, label, detail, badge, city, onPick, index, animate }) {
  const { t } = useTranslation();
  const { media, creditBlock } = usePhoto({ image, illustration: illustrationForCategory(place.category), alt: t('image.alt', { name: label }), className: 'size-20 shrink-0 rounded-xl' });
  return (
    <m.li {...cascadeProps(index, animate)} className="rounded-xl border-2 border-line p-2">
      <div className="flex items-stretch gap-2">
        {media}
        <button
          type="button"
          onClick={onPick}
          className="flex min-h-12 flex-1 items-start gap-3 rounded-lg p-1 text-left hover:bg-primary-soft"
        >
          <span className="flex-1">
            <span className="block font-semibold">{label}</span>
            <span className="block text-ink-muted">{detail}</span>
            {badge}
          </span>
        </button>
      </div>
      {creditBlock}
      {place.category === 'restaurant' && (
        <div className="flex justify-end">
          <ReviewLinks place={place} city={city} name={label} variant="link" />
        </div>
      )}
    </m.li>
  );
}

/** Nombre de lieux affichés : suggestions du créneau, ou liste d'un type (ou de tous). */
const LIMITS = { suggested: { reserve: 3, more: 8 }, other: { reserve: 10, more: 20 } };

/**
 * Lieu saisi librement (absent de la liste) : nom obligatoire, adresse ou
 * position facultative (mêmes outils que le lieu d'une étape personnelle).
 * @param {{ step: object, trip: object, rules: any, onSubmit: (custom: { name: string, location: object | null }) => void }} props
 */
function CustomPlaceForm({ step, trip, rules, onSubmit }) {
  const { t } = useTranslation();
  const max = rules.personalStep.titleMaxLength;
  const [name, setName] = useState('');
  const [location, setLocation] = useState(null);
  const [showError, setShowError] = useState(false);
  const error = customPlaceError(name, rules);

  const submit = () => {
    if (error) {
      setShowError(true);
      return;
    }
    onSubmit({ name, location });
  };

  return (
    // Pas de <form> : Entrée (dans le nom ou l'adresse) ne remplace pas l'étape, seul le bouton le fait.
    <section aria-labelledby="replace-custom-title" className="space-y-3 border-t-2 border-line pt-4">
      <h3 id="replace-custom-title" className="text-lg font-semibold">
        {t('replace.custom.title')}
      </h3>
      <p className="text-ink-muted">{t('replace.custom.hint')}</p>
      <div className="space-y-1">
        <label htmlFor="replace-custom-name" className="block font-medium">
          {t('replace.custom.label')}
        </label>
        <input
          id="replace-custom-name"
          type="text"
          value={name}
          maxLength={max}
          placeholder={t('replace.custom.placeholder')}
          onChange={(e) => setName(e.target.value)}
          aria-invalid={showError && error ? true : undefined}
          aria-describedby="replace-custom-count replace-custom-error"
          className="min-h-12 w-full rounded-xl border-2 border-ink-muted bg-surface px-3 text-base"
        />
        <p id="replace-custom-count" className="text-ink-muted">
          {t('replace.custom.count', { count: name.length, max })}
        </p>
        <FieldError id="replace-custom-error">{showError && error && t(`replace.custom.errors.${error}`, { max })}</FieldError>
      </div>
      {name.trim() && (
        <section aria-labelledby="replace-custom-place-title" className="space-y-2">
          <h4 id="replace-custom-place-title" className="font-semibold">
            {t('replace.custom.placeTitle')}
          </h4>
          <p className="text-ink-muted">{t('personal.placeHint')}</p>
          <LodgingPicker
            idPrefix="replace-custom-place"
            value={location}
            // Le nom saisi reste celui du lieu : le nom trouvé par la recherche d'adresse n'est pas repris.
            onChange={(v) => setLocation(v ? { address: v.address, lat: v.lat, lon: v.lon } : null)}
            destination={location ?? step.place ?? trip.destination}
            searchLabel={t('personal.placeSearch')}
            icon={MapPin}
            longPress
            withName={false}
            labels={{
              selected: t('personal.placeSelected'),
              hint: t('personal.placeSearchHint'),
              placeholder: t('personal.placePlaceholder'),
              chooseOnMap: t('personal.chooseOnMap'),
              mapHint: t('personal.mapHint'),
              mapLabel: t('personal.mapLabel')
            }}
          />
          {location && (
            <Button variant="ghost" onClick={() => setLocation(null)}>
              {t('personal.removePlace')}
            </Button>
          )}
        </section>
      )}
      <Button variant="secondary" icon={PenLine} onClick={submit} className="w-full">
        {t('replace.custom.submit')}
      </Button>
    </section>
  );
}

/**
 * Remplacement d'une étape : les 3 meilleurs candidats de la réserve
 * (trip.candidates, disponible hors ligne) qui conviennent au créneau, ou,
 * au choix de l'utilisateur, les lieux de tous les types ou d'un type précis
 * (puces de filtre) ; puis "Plus de choix" qui interroge la fonction places
 * quand le réseau est disponible. En bas, un champ libre pour un lieu absent
 * de la liste (l'étape devient une étape personnelle). Photos des candidats
 * demandées à l'affichage (fonction images) ; le lieu choisi garde la sienne.
 * @param {{
 *   trip: object, dayIndex: number, stepIndex: number, rules: any,
 *   onPick: (place: object) => void,
 *   onPickCustom: (custom: { name: string, location: { address: string, lat: number, lon: number } | null }) => void,
 *   onClose: () => void
 * }} props
 */
export default function ReplaceStepDialog({ trip, dayIndex, stepIndex, rules, onPick, onPickCustom, onClose }) {
  const { t, i18n } = useTranslation();
  const { placeName, stepName } = usePlaceName();
  const format = useFormat();
  const online = useOnlineStatus();
  const [filter, setFilter] = useState('suggested');
  const [extra, setExtra] = useState({ status: 'idle', places: [], lunch: null });
  const step = trip.days[dayIndex].steps[stepIndex];
  // Lieux demandés au serveur : suggestions, ceux du créneau (dîner : restaurants uniquement, quel que
  // soit le choix du déjeuner) ; autre filtre, restaurants et marchés compris.
  const lunch = filter !== 'suggested' ? 'both' : step.type === 'dinner' ? 'restaurant' : trip.lunch;
  // « Plus de choix » déjà chargé avec les mêmes lieux (ou tous : "both") : pas de nouvel appel.
  const more = extra.status === 'ok' && (extra.lunch === lunch || extra.lunch === 'both');
  const limits = LIMITS[filter === 'suggested' ? 'suggested' : 'other'];
  const options = alternativesFor(trip, dayIndex, stepIndex, { filter, limit: more ? limits.more : limits.reserve, extraPlaces: more ? extra.places : [] });
  const [images, setImages] = useState({});
  // Résultats en cascade à leur premier affichage (par filtre : candidats de la réserve, puis "Plus de choix").
  const allowed = useMotionAllowed();
  const firstShow = useFirstShow(`replace:${step.id}:${filter}:${more ? 'more' : 'reserve'}`);
  const animate = allowed && firstShow;
  const wanted = options.filter((p) => p.wikidata && !p.image && !(p.wikidata in images)).map((p) => p.wikidata).join(',');
  useEffect(() => {
    if (!wanted || !online) return undefined;
    let alive = true;
    photosForPlaces(wanted.split(',').map((wikidata) => ({ wikidata })))
      .then((found) => alive && setImages((current) => ({ ...current, ...found })))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [wanted, online]);
  const imageOf = (p) => p.image ?? (p.wikidata ? images[p.wikidata] : null) ?? null;

  const loadMore = async () => {
    setExtra({ status: 'loading', places: [], lunch: null });
    try {
      const { data } = await getPlaces({
        lat: trip.destination.lat,
        lon: trip.destination.lon,
        radiusKm: trip.destination.radiusKm,
        countryCode: trip.destination.countryCode,
        profile: trip.profile,
        lunch,
        lang: i18n.resolvedLanguage
      });
      setExtra({ status: 'ok', places: data.places, lunch });
    } catch (error) {
      setExtra({ status: 'error', places: [], lunch: null, error });
    }
  };

  const filterLabel = (id) => (id === 'suggested' || id === 'all' ? t(`replace.filters.${id}`) : t(`addStep.types.${id}.label`));

  return (
    <Dialog title={t('replace.title', { name: stepName(step) ?? t(freeLabelKey(step)) })} onClose={onClose}>
      {/* Une ligne qui défile horizontalement : tous les types de lieux, au choix. */}
      <div role="group" aria-label={t('replace.filters.label')} className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [&>*]:shrink-0">
        {REPLACE_FILTERS.map((id) => (
          <Chip key={id} selected={filter === id} onChange={() => setFilter(id)}>
            {filterLabel(id)}
          </Chip>
        ))}
      </div>
      {options.length === 0 && (
        <div className="flex flex-col items-center gap-2 text-center">
          <Illustration name="noResults" className="aspect-[4/3] w-full max-w-48 rounded-3xl" />
          <p className="text-ink-muted">{t('replace.none')}</p>
        </div>
      )}
      <ul className="space-y-2">
        {options.map((p, i) => {
          const km = step.place ? distanceKm(step.place, p) : null;
          const image = imageOf(p);
          return (
            <Candidate
              key={p.id}
              index={i}
              animate={animate}
              place={p}
              image={image}
              label={placeName(p)}
              city={trip.destination.name}
              detail={`${t(`categories.${p.category}`)}${km !== null ? ` · ${t('replace.distance', { km: format.number(km, { maximumFractionDigits: 1 }) })}` : ''}`}
              badge={
                p.certified &&
                p.certification && (
                  <Badge tone="accent" icon={BadgeCheck} className="mt-1">
                    {t(`certifications.${p.certification}`)}
                  </Badge>
                )
              }
              onPick={() => onPick(image && !p.image ? { ...p, image } : p)}
            />
          );
        })}
      </ul>
      {!more && (
        <Button variant="secondary" icon={Search} onClick={loadMore} disabled={!online || extra.status === 'loading'} className="w-full">
          {extra.status === 'loading' ? t('replace.loading') : t('replace.more')}
        </Button>
      )}
      {!online && <p className="text-ink-muted">{t('replace.offline')}</p>}
      {extra.status === 'error' && <p className="font-medium text-danger-on-soft">{t(extra.error.messageKey ?? 'errors.unknown')}</p>}
      <CustomPlaceForm step={step} trip={trip} rules={rules} onSubmit={onPickCustom} />
    </Dialog>
  );
}
