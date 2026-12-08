// Čisté skládání údajů pro kartu vybraného místa na 2D mapě (památky, rekordy, odjezdy MHD, vozidla).
import { LANDMARK_INFO } from './landmarks.js';
import { matchLandmark } from './landmark-match.js';
import { CAR_PRICE } from './garage.js';
import { SERIES_LENGTH } from './target-practice.js';
import { TRANSIT_LABELS } from './map-live.js';
import { formatDistance } from '../util/format.js';

export function formatTravelTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 45) return 'do 1 min';
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `asi ${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `asi ${h} h ${m} min` : `asi ${h} h`;
}

export function landmarkProgress(landmarks = []) {
  const total = landmarks.length;
  let found = 0;
  for (const lm of landmarks) if (lm.found) found++;
  return { found, total, text: `Památky ${found} / ${total}` };
}

function formatDepartureWait(row, now) {
  if (row.boarding) return 'Právě nastupuje';
  const diff = Math.max(0, row.time - now);
  if (diff < 60) return 'do 1 min';
  return `za ${Math.round(diff / 60)} min`;
}

function routeSummary(airDistance, preview) {
  const airText = formatDistance(airDistance);
  if (!preview) return `${airText} od tebe`;
  if (!preview.found) return `${airText} od tebe · trasu se nepodařilo najít`;
  const timeText = formatTravelTime(preview.seconds);
  if (preview.mode === 'heli') return `Let ${formatDistance(preview.distance)} · ${timeText}`;
  const label = preview.mode === 'foot' ? 'Pěšky' : preview.mode === 'bike' ? 'Na kole' : 'Trasa';
  return `${label} ${formatDistance(preview.distance)} · ${timeText}`;
}

function activityCard(place, stats = {}) {
  if (place.golf) {
    const best = stats.minigolfBest;
    return {
      badge: best ? `Minigolf · rekord ${best} úderů` : 'Minigolf · 3 jamky',
      badgeTone: best ? 'ok' : 'accent',
      detail: best
        ? 'Zahraj znovu tři jamky minigolfu a zkus překonat osobní rekord.'
        : 'Zatím bez rekordu – zahraj tři jamky minigolfu nebo projdi zkušební trasu.',
    };
  }
  if (place.bowling) {
    const best = stats.bowlingBest;
    return {
      badge: best ? `Bowling · rekord ${best} bodů` : 'Bowling a kulečník',
      badgeTone: best ? 'ok' : 'accent',
      detail: best
        ? 'Deset kol bowlingu nebo osmičkový kulečník (trénink, proti počítači i pro dva).'
        : 'Zatím bez rekordu – zahraj deset kol bowlingu nebo přejdi ke kulečníku.',
    };
  }
  if (place.targets) {
    const best = stats.targetSeriesBest;
    return {
      badge: Number.isInteger(best) ? `Terče · rekord ${best} / ${SERIES_LENGTH}` : `Série ${SERIES_LENGTH} terčů`,
      badgeTone: Number.isInteger(best) ? 'ok' : 'accent',
      detail: Number.isInteger(best)
        ? 'Zkus překonat nejlepší bodovanou sérii nebo si dej volný trénink.'
        : 'Zatím bez rekordu – vyzkoušej volný trénink nebo sérii deseti kotoučů.',
    };
  }
  return { badge: 'Aktivita', badgeTone: 'accent', detail: '' };
}

function stopCard(place, { timetable, clock, liveTransit }) {
  if (!timetable || !clock) return { badge: 'Zastávka MHD', badgeTone: 'info', detail: '', rows: [] };
  const station = Number.isInteger(place.station) ? place.station : timetable.nearest(place.x, place.z, 35);
  const board = station >= 0 ? timetable.departuresAt(station, clock, 90 * 60, liveTransit) : null;
  const rows = (board?.rows ?? []).slice(0, 3).map((row) => ({
    ref: row.ref,
    type: row.type,
    destination: row.destination,
    timeText: formatDepartureWait(row, clock.now),
    boarding: Boolean(row.boarding),
  }));
  return {
    badge: 'Zastávka MHD',
    badgeTone: 'info',
    detail: rows.length ? '' : 'V nejbližších 90 minutách nejedou žádné spoje.',
    rows,
  };
}

function transitVehicleCard(place) {
  const kind = TRANSIT_LABELS[place.type] ?? 'Spoj MHD';
  const badge = `${kind} · linka ${place.ref ?? '?'}`;
  const next = place.nextStop;
  let detail = place.destination ? `Směr ${place.destination}.` : 'Aktivní spoj v provozu PMDP.';
  let goLabel = 'Navigovat sem';
  if (next) {
    if (next.leavingRoute) {
      detail = `Konečná zastávka: ${next.name} (vůz už končí jízdu).`;
      goLabel = 'Navigovat ke konečné';
    } else if (next.boarding) {
      detail = `Právě stojí na zastávce ${next.name}.`;
      goLabel = 'Navigovat k příští zastávce';
    } else if (next.atTerminus) {
      detail = `Příští a konečná zastávka: ${next.name}.`;
      goLabel = 'Navigovat k příští zastávce';
    } else {
      detail = `Příští zastávka: ${next.name}.`;
      goLabel = 'Navigovat k příští zastávce';
    }
  }
  return { badge, badgeTone: 'info', detail, goLabel };
}

function garageCard(garage) {
  const snapshot = garage?.snapshot?.() ?? garage?.owned ?? null;
  if (!snapshot) {
    return {
      badge: `Garáž · auto za ${CAR_PRICE.toLocaleString('cs-CZ')} Kč`,
      badgeTone: 'info',
      detail: 'Koupíš zde vlastní auto a můžeš ho opravovat i vylepšovat.',
    };
  }
  const health = Math.round(snapshot.health ?? 100);
  const outside = Boolean(garage?.active);
  const repair = garage?.repairPrice ?? 0;
  const parts = [`Stav vozu: ${health} %`, outside ? 'zaparkováno venku' : 'uloženo v garáži'];
  if (repair > 0) parts.push(`oprava za ${repair} Kč`);
  return {
    badge: 'Moje garáž',
    badgeTone: health < 60 ? 'warn' : 'ok',
    detail: parts.join(' · '),
  };
}

function ownedCarCard(garage) {
  const health = Math.round(garage?.active?.health ?? garage?.owned?.health ?? 100);
  return {
    badge: `Moje auto · ${health} %`,
    badgeTone: health < 60 ? 'warn' : 'ok',
    detail: health < 100 ? 'Auto je poškozené – opravit ho můžeš v garáži u hlavního nádraží.' : 'Auto je v pořádku.',
  };
}

export function buildPlaceCard(
  place,
  {
    allowed = true,
    focus = { x: 0, z: 0 },
    landmarks = [],
    stats = {},
    garage,
    bikes,
    timetable,
    clock,
    liveTransit,
    preview,
  } = {},
) {
  const navPoint = place.transitVehicle && place.nextStop ? place.nextStop : place;
  const airDistance = Math.hypot(navPoint.x - focus.x, navPoint.z - focus.z);
  const title = allowed ? (place.title ?? place.name) : 'Mimo herní oblast';
  const summary = allowed ? routeSummary(airDistance, preview) : `${formatDistance(airDistance)} od tebe`;
  if (!allowed)
    return { title, badge: '', badgeTone: '', summary, detail: '', rows: [], access: '', goLabel: 'Navigovat sem' };

  let badge = '',
    badgeTone = '',
    detail = '',
    rows = [],
    goLabel = 'Navigovat sem';
  const access = place.bike ? (bikes?.access?.(place) ?? '') : (place.access ?? '');

  if (place.transitVehicle) {
    ({ badge, badgeTone, detail, goLabel } = transitVehicleCard(place));
  } else if (place.activity) {
    ({ badge, badgeTone, detail } = activityCard(place, stats));
  } else if (place.stop) {
    ({ badge, badgeTone, detail, rows } = stopCard(place, { timetable, clock, liveTransit }));
  } else if (place.garage) {
    ({ badge, badgeTone, detail } = garageCard(garage));
  } else if (place.ownedCar) {
    ({ badge, badgeTone, detail } = ownedCarCard(garage));
  } else if (place.heli) {
    badge = 'Vrtulník';
    badgeTone = 'info';
    detail = 'Volný vrtulník připravený k letu.';
  } else if (place.bike) {
    badge = 'Pilsen Bike';
    badgeTone = 'ok';
  } else if (place.police) {
    badge = 'Policejní služebna';
    badgeTone = 'info';
  } else if (place.street) {
    badge = 'Ulice';
    badgeTone = 'muted';
  } else {
    const landmark = matchLandmark(place, landmarks);
    if (landmark) {
      if (landmark.found) {
        badge = 'Objeveno';
        badgeTone = 'ok';
        detail = LANDMARK_INFO[landmark.name] ?? 'Tuto památku už máš objevenou.';
      } else {
        badge = 'Neobjeveno';
        badgeTone = 'muted';
        detail = 'Ještě neobjeveno – dojeď nebo dojdi k místu pro objevení (+150 Kč).';
      }
    }
  }

  return { title, badge, badgeTone, summary, detail, rows, access, goLabel };
}
