import { insideMap } from './map-view.js';
import { findSafeFootSpot } from './map-fast-travel.js';
import { travelBounds } from '../world/travel-bounds.js';

// Směr od středu herní oblasti. Pro šipku stačí směr, polohu telefonu mimo mapu neuchováváme.
export function phoneDirection(origin, latitude, longitude) {
  const rad = Math.PI / 180;
  const lat = latitude * rad,
    start = origin.lat * rad,
    lon = (longitude - origin.lon) * rad;
  const angle = Math.atan2(
    Math.sin(lon) * Math.cos(lat),
    Math.cos(start) * Math.sin(lat) - Math.sin(start) * Math.cos(lat) * Math.cos(lon),
  );
  return { x: Math.sin(angle), z: -Math.cos(angle) };
}

export function arrowOnEdge(view, direction) {
  // Na přehledové mapě patří šipka k hranici města, při přiblížení k viditelnému okraji.
  const [left, top] = view.screen(view.area.minX, view.area.minZ);
  const [right, bottom] = view.screen(view.area.maxX, view.area.maxZ);
  const cx = view.width / 2,
    cy = view.height / 2;
  const reach = (component, distance) =>
    Math.abs(component) < 1e-10 ? Infinity : Math.max(0, distance - 15) / Math.abs(component);
  const dx = direction.x,
    dz = direction.z;
  const length = Math.min(
    reach(dx, dx > 0 ? Math.min(right, view.width) - cx : cx - Math.max(0, left)),
    reach(dz, dz > 0 ? Math.min(bottom, view.height) - cy : cy - Math.max(0, top)),
  );
  return { x: cx + length * dx, y: cy + length * dz, angle: Math.atan2(dz, dx) };
}

export function phoneFootSpot(game, point, bounds) {
  return findSafeFootSpot(game.world, point, bounds, (pt, radius) => game._platformClear(pt, radius));
}

export function initPhoneLocation(
  game,
  { button, status, active, canUse = () => true, play, openMap, showClock, ask },
) {
  let request = 0;
  function cancel() {
    request++;
    button.disabled = !canUse();
    status.textContent = '';
  }
  async function apply(coords, current) {
    const { latitude, longitude } = coords;
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 ||
      Math.abs(longitude) > 180
    ) {
      status.textContent = 'Telefon vrátil neplatnou polohu. Zkus to znovu.';
      return;
    }
    const w = game.world,
      bounds = travelBounds(w, 'foot');
    const point = w.gpsToWorld(latitude, longitude);
    const inside = insideMap(bounds, point.x, point.z);
    const spot = inside ? phoneFootSpot(game, point, bounds) : null;
    if (inside && !spot) {
      status.textContent = 'U této polohy se nepodařilo najít schůdné místo.';
      return;
    }
    if (
      game.shifts.active ||
      game.ride ||
      (inside && (game.activities.active || game.jobs.job || game.bikes?.rental))
    ) {
      const message = inside
        ? 'Přesun ukončí současnou jízdu nebo aktivitu.'
        : 'Změna času ukončí jízdu MHD. Zůstaneš na stejném místě.';
      const accepted = await ask(inside ? 'Přesunout se k telefonu?' : 'Použít aktuální čas v Plzni?', message, {
        acceptLabel: inside ? 'Přesunout se' : 'Změnit čas',
        trigger: button,
      });
      if (!current()) return;
      if (!accepted) {
        status.textContent = '';
        return;
      }
    }
    const previousRide = !inside && game.ride && { x: game.focus.x, y: game.focus.y, z: game.focus.z };
    if (spot && game.jobs.job) game.jobs.interrupt('Přesun podle telefonu', false);
    game.usePragueTime();
    if (spot) {
      game._toFoot(spot.x, spot.z);
      game.player.setWalking(true);
      game._updateCamera(0);
      game.areaMap.phoneDirection = null;
    } else {
      if (previousRide) game.player.place(previousRide.x, previousRide.z, previousRide.y);
      const center = w.worldToGps((bounds.minX + bounds.maxX) / 2, (bounds.minZ + bounds.maxZ) / 2);
      game.areaMap.phoneDirection = phoneDirection(center, latitude, longitude);
    }
    showClock();
    const saved = game.save();
    if (inside) {
      play();
      game.hud.toast(saved ? 'Jsi u polohy telefonu. Platí aktuální čas v Plzni.' : game.saveError);
    } else {
      game.areaMap.phoneSaveError = saved ? '' : game.saveError;
      openMap();
      game.areaMap.view.overview();
      game.areaMap.render();
    }
  }
  button.addEventListener('click', () => {
    if (button.disabled || !active() || !canUse()) return;
    if (!navigator.geolocation || !window.isSecureContext) {
      status.textContent = 'Poloha není dostupná. Otevři hru přes HTTPS v prohlížeči s přístupem k poloze.';
      return;
    }
    const id = ++request;
    button.disabled = true;
    status.textContent = 'Zjišťuji polohu telefonu…';
    const current = () => id === request && active() && canUse();
    const fail = (error) => {
      if (!current()) return;
      button.disabled = !canUse();
      status.textContent =
        error?.code === 1
          ? 'Přístup k poloze je zamítnutý. Povolení můžeš změnit v nastavení webu.'
          : error?.code === 3
            ? 'Telefon včas neurčil polohu. Zkus to znovu.'
            : 'Polohu se nepodařilo zjistit. Zkus to znovu.';
    };
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => {
          if (!current()) return;
          button.disabled = !canUse();
          void apply(coords, current);
        },
        fail,
        { enableHighAccuracy: true, maximumAge: 0, timeout: 12000 },
      );
    } catch (error) {
      fail(error);
    }
  });
  return cancel;
}
