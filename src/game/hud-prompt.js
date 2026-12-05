import { escapeHtml } from '../util/html.js';

export function promptFor({ mode, footAction, swimming, bike, shift, cabin, ride, heli, touch, gamepad }) {
  const key = gamepad ? 'A / ✕' : 'F';
  let html = '',
    actionLabel;
  if (mode === 'foot') {
    actionLabel = footAction;
    if (actionLabel) html = `<kbd>${key}</kbd>${escapeHtml(actionLabel)}`;
    else if (swimming) html = 'Plaveš…';
  } else if (mode === 'bike') {
    actionLabel = bike;
    html = `<kbd>${key}</kbd>${escapeHtml(actionLabel)}`;
  } else if (shift) {
    actionLabel = 'Obsloužit dveře';
    const pedals = gamepad ? 'RT / R2 Plyn · LT / L2 Brzda' : touch ? '▲ Plyn · ▼ Brzda' : 'W Plyn · S Brzda';
    html = `${pedals} · ${key} Dveře`;
  } else if (cabin) {
    actionLabel = cabin.action;
    const closed = actionLabel === 'Vystoupit' && (!ride.canAlight || ride.doorFraction < 0.85);
    html = closed
      ? 'Dveře jsou zavřené'
      : actionLabel
        ? `<kbd>${key}</kbd>${escapeHtml(actionLabel)}`
        : 'Přejdi k sedadlu nebo ke dveřím';
    const stop = ride.stops[ride.stopIndex];
    if (stop) html += ` · ${escapeHtml(stop[1])}`;
    if (ride.event.trip.exit && ride.stopIndex === ride.stops.length - 1) html += ' · poslední zastávka na mapě';
  } else if (mode === 'transit') {
    const st = ride.stops[ride.stopIndex];
    const boundary = ride.event.trip.exit && ride.stopIndex === ride.stops.length - 1;
    if (ride.canAlight) {
      actionLabel = 'Vystoupit';
      html = `<kbd>${key}</kbd>${actionLabel} · ${escapeHtml(st[1])}`;
    } else if (st) html = `Příští zastávka · ${escapeHtml(st[1])}`;
    if (boundary) html += ' · poslední zastávka na mapě';
  } else if (mode === 'car' || mode === 'heli') {
    actionLabel = 'Vystoupit';
    if (mode === 'heli' && heli.landed && heli.speed < 2) html = `<kbd>${key}</kbd>${actionLabel}`;
  }
  return { html, actionLabel };
}
