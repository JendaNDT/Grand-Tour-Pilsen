import { arrowOnEdge } from './phone-location.js';
import { GARAGE } from './garage.js';
import { CABIN_SERVICES } from './tram-cabin.js';
import { ACTIVITY_SITES } from './activity-sites.js';
import { POLICE_STATIONS } from './police-stations.js';
import { MAP_CATEGORIES, initMapSearch } from './map-search.js';
import { MAP_LAYERS, isLayerVisible, toggleMapLayer } from './map-layers.js';
import { MapView, insideMap } from './map-view.js';
import { PAD } from './gamepad.js';
import { markPadFocus, navigatePad, visibleControl } from './gamepad-ui.js';
import { drawAreaMap } from './map-drawing.js';
import { pickMapTarget, siteLayer } from './map-targets.js';
import { buildPlaceCard, formatMapDistance, landmarkProgress } from './map-card.js';
import { computeRoutePreview } from './map-route-preview.js';
import { nearestUnfoundLandmark, pickSurpriseTarget } from './map-exploration.js';
import { formatPursuitStatus } from './map-live.js';
import { fastTravelState, gameFastTravelContext } from './map-fast-travel.js';
import { MapAerialCache, aerialAllowed } from './map-aerial.js';
import { effectsRandom } from './random.js';
import { QUALITY } from '../config.js';
import { travelBounds } from '../world/travel-bounds.js';

const el = (id) => document.getElementById(id);

const directions = [
  'na východ',
  'na jihovýchod',
  'na jih',
  'na jihozápad',
  'na západ',
  'na severozápad',
  'na sever',
  'na severovýchod',
];

export class AreaMap {
  constructor(game, onClose, ask) {
    this.onClose = onClose;
    this.ask = ask;
    this.game = game;
    this.canvas = el('bigmap-canvas');
    this.pointers = new Map();
    this.frame = 0;
    this.layerButtons = new Map();
    this.categoryButtons = new Map();
    const { world } = game;
    const priority = { city: 0, town: 1, village: 2, suburb: 3 };
    this.places = world.meta.places
      .filter((place) => Object.hasOwn(priority, place[3]))
      .sort((a, b) => priority[a[3]] - priority[b[3]]);
    this.sites = (world.sady?.solids ?? [])
      .filter((site) => !site.wall)
      .map(({ x, z, name, walk }) => ({ x, z, name, walk, exact: true }));
    for (const service of CABIN_SERVICES) {
      const stop = game.transit.timetable.stops.find((stop) => stop[3] === service.stop);
      if (stop)
        this.sites.push({
          name: service.name,
          x: stop[1],
          z: stop[2],
          exact: true,
          transit: true,
          aliases: [...service.aliases, service.trip],
          access: service.access,
        });
    }
    this.sites.push({
      ...GARAGE,
      exact: true,
      garage: true,
      access: 'Ke koupi a servisu auta přijď ke garáži a otevři ji na mapě.',
    });
    this.sites.push(...game.bikes.mapSites());
    this.sites.push(...POLICE_STATIONS.map((station) => ({ ...station, exact: true, police: true })));
    this.sites.push(...ACTIVITY_SITES.map((site) => ({ ...site, exact: true, activity: true })));
    this.search = initMapSearch(
      world,
      (place) => this.select(place, true),
      game.transit.timetable.stops,
      this.sites,
      () => game.focus,
      {
        helis: () => game.helis,
        ownedCar: () => game.garage?.active ?? null,
        landmarks: () => game.jobs.landmarks,
        onCategoryChange: (active) => this._syncCategories(active),
      },
    );
    this._initToolbar();
    this.bindGestures();
    el('map-cancel').onclick = () => {
      game.jobs.waypoint = null;
      game.jobs.walking.clear();
      game.jobs.cycling.clear();
      if (!game.jobs.job) game.jobs.route = null;
      this.clearPreview();
      this.redraw();
    };
    el('map-home').onclick = () => {
      this.view.home(game.focus.x, game.focus.z);
      this.clearPreview();
      this.redraw();
    };
    el('map-overview').onclick = () => {
      this.view.overview();
      this.redraw();
    };
    el('map-zoom-in').onclick = () => {
      this.view.zoom(1.6);
      this.redraw();
    };
    el('map-zoom-out').onclick = () => {
      this.view.zoom(1 / 1.6);
      this.redraw();
    };
    el('map-go').onclick = () => this._navigateSelected();
    el('bigmap-close').onclick = () => game.toggleMap(false);
    new ResizeObserver(() => {
      if (!game.mapOpen || !this.view) return;
      this.view.resize(this.canvas.clientWidth, this.canvas.clientHeight);
      this.redraw();
    }).observe(this.canvas);
  }

  _navigateSelected() {
    const place = this.selected;
    if (!place) return;
    const target =
      place.transitVehicle && place.nextStop
        ? { x: place.nextStop.x, z: place.nextStop.z, name: place.nextStop.name, stop: true, exact: true }
        : place;
    if (!insideMap(this.view.area, target.x, target.z)) return;
    this.game.jobs.setWaypoint(
      target.x,
      target.z,
      target.name,
      target.stop || target.exact,
      target.bike ? null : target.walk,
      target.bike ? target.id : undefined,
    );
    this.game.toggleMap(false);
  }

  _initToolbar() {
    const layersBar = el('bigmap-layers');
    if (layersBar) {
      layersBar.replaceChildren();
      for (const layer of MAP_LAYERS) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'map-chip';
        button.dataset.layer = layer.id;
        button.textContent = layer.label;
        button.addEventListener('click', () => this.toggleLayer(layer.id));
        layersBar.append(button);
        this.layerButtons.set(layer.id, button);
      }
    }
    const categoriesBar = el('bigmap-categories');
    if (categoriesBar) {
      categoriesBar.replaceChildren();
      for (const category of MAP_CATEGORIES) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'map-chip map-category-chip';
        button.dataset.category = category.id;
        button.setAttribute('aria-pressed', 'false');
        button.textContent = category.label;
        button.addEventListener('click', () => this.search.openCategory(category.id));
        categoriesBar.append(button);
        this.categoryButtons.set(category.id, button);
      }
    }
    this.lastSurprise = null;
    const nearestBtn = el('map-nearest-unfound');
    if (nearestBtn) nearestBtn.onclick = () => this.selectNearestUnfound();
    const surpriseBtn = el('map-surprise');
    if (surpriseBtn) surpriseBtn.onclick = () => this.selectSurprise();
    const travelBtn = el('map-travel');
    if (travelBtn) travelBtn.onclick = () => this._fastTravelSelected();
    const low = QUALITY.groundTex === 256;
    this.aerial = new MapAerialCache(this.game.world, this.game.chunks?.orthophoto ?? null, {
      maxRequests: low ? 2 : 4,
      capacity: low ? 16 : 36,
      maxBlocks: low ? 16 : 24,
      onUpdate: () => this.redraw(),
    });
    this.lastAerialState = { active: false, zoomedOut: false, drawn: 0 };
    this._aerialNotice = '';
    this._aerialNoticeTimer = 0;
    this._noticeTimer = 0;
    const styleBtn = el('map-style');
    if (styleBtn) styleBtn.onclick = () => this.toggleMapStyle();
  }

  notify(message, tone = '') {
    const node = el('map-notice');
    if (!node) {
      if (message) this.game.hud?.toast(message, tone);
      return;
    }
    clearTimeout(this._noticeTimer);
    node.textContent = message;
    node.classList.toggle('bad', tone === 'bad');
    node.hidden = !message;
    if (message) {
      this._noticeTimer = setTimeout(() => {
        node.hidden = true;
        node.textContent = '';
        node.classList.remove('bad');
      }, 3800);
    }
  }

  _showAerialNotice(message) {
    this._aerialNotice = message;
    clearTimeout(this._aerialNoticeTimer);
    this._aerialNoticeTimer = setTimeout(() => {
      this._aerialNotice = '';
      this._syncMapStyle(this.lastAerialState);
    }, 4500);
    this._syncMapStyle(this.lastAerialState);
  }

  toggleMapStyle() {
    if (!aerialAllowed()) {
      this._showAerialNotice('Letecký podklad je vypnutý parametrem v adrese.');
      return;
    }
    if (this.game.orthophotoEnabled === false) {
      this._showAerialNotice('Letecké snímky jsou vypnuté v Nastavení.');
      return;
    }
    // Pokud počáteční stažení katalogu selhalo (dočasný výpadek), dovolíme nový pokus.
    if (this.aerial?.shared && this.aerial.shared.blocks === null && !this.aerial.shared.loading) {
      this.aerial.shared.blocks = undefined;
    }
    if (!this.aerial?.available) {
      this._showAerialNotice('Letecký podklad není dostupný.');
      return;
    }
    this._aerialNotice = '';
    clearTimeout(this._aerialNoticeTimer);
    this.game.mapStyle = this.game.mapStyle === 'aerial' ? 'vector' : 'aerial';
    if (this.game.mapStyle !== 'aerial') this.aerial.sync([]);
    this.game.save();
    if (this.game.mapOpen && this.view) this.render();
    else this._syncMapStyle(null);
  }

  _syncMapStyle(aerialState) {
    const aerialOn =
      this.game.mapStyle === 'aerial' &&
      this.game.orthophotoEnabled !== false &&
      aerialAllowed() &&
      Boolean(this.aerial?.available);
    const styleBtn = el('map-style');
    if (styleBtn) {
      styleBtn.setAttribute('aria-pressed', String(aerialOn));
      styleBtn.textContent = aerialOn ? 'Mapa' : 'Letecky';
      styleBtn.title = aerialOn ? 'Přepnout na kreslenou mapu' : 'Přepnout na letecký pohled';
    }
    const hint = el('map-aerial-hint');
    if (!hint) return;
    let text = '';
    if (this._aerialNotice) text = this._aerialNotice;
    else if (aerialOn && aerialState?.zoomedOut) text = 'Pro letecký pohled přibliž mapu';
    else if (aerialOn && !aerialState?.active && (this.aerial?.inflight?.size || this.aerial?.loadingManifest)) {
      text = 'Načítám letecký podklad…';
    }
    hint.textContent = text;
    hint.hidden = !text;
  }

  async _fastTravelSelected() {
    const btn = el('map-travel');
    if (!this.selected || !btn || !visibleControl(btn)) return;
    btn.disabled = true;
    const original = btn.textContent;
    try {
      await this.game.fastTravel(this.selected, {
        confirmFn: async (message) =>
          (await this.ask('Rychlý přesun', message, { acceptLabel: 'Přenést se' })) && this.game.mapOpen,
        onStatus: (message) => {
          btn.textContent = message;
        },
      });
    } finally {
      btn.disabled = false;
      btn.textContent = original || 'Přenést se sem';
      if (this.game.mapOpen && !btn.hidden) btn.focus({ preventScroll: true });
    }
  }

  _syncFastTravel(place, allowed) {
    const travelBtn = el('map-travel');
    const travelNote = el('map-travel-note');
    const atGarage = Boolean(allowed && place?.garage && this.game.garage.near);
    const state = fastTravelState(place, gameFastTravelContext(this.game, allowed));
    if (travelBtn) {
      if (!this.game.fastTravelBusy) {
        travelBtn.textContent = 'Přenést se sem';
        travelBtn.disabled = false;
      }
      travelBtn.hidden = !state.allowed || atGarage;
    }
    if (travelNote) {
      travelNote.textContent = state.locked ? state.reason : '';
      travelNote.hidden = !state.locked || atGarage;
    }
  }

  selectNearestUnfound() {
    const target = nearestUnfoundLandmark(this.game.jobs.landmarks, this.game.focus);
    if (!target) {
      this.notify('Všech ' + this.game.jobs.landmarks.length + ' památek už máš objevených!');
      return;
    }
    this.search.clearResults();
    this.select(target, true);
  }

  selectSurprise() {
    const target = pickSurpriseTarget({
      landmarks: this.game.jobs.landmarks,
      places: this.places,
      exploration: this.game.exploration,
      lastName: this.lastSurprise,
      random: effectsRandom,
    });
    if (!target) {
      this.notify('Celá oblast je prozkoumaná!');
      return;
    }
    this.lastSurprise = target.name;
    this.search.clearResults();
    this.select(target, true);
  }

  _syncLayers() {
    for (const [id, button] of this.layerButtons) {
      const visible = isLayerVisible(this.game.mapLayers, id, this.game.mode);
      button.setAttribute('aria-pressed', String(visible));
    }
  }

  _syncCategories(active) {
    for (const [id, button] of this.categoryButtons) {
      button.setAttribute('aria-pressed', String(id === active));
    }
  }

  toggleLayer(id) {
    this.game.mapLayers = toggleMapLayer(this.game.mapLayers, id, this.game.mode);
    if (this.selected && siteLayer(this.selected) === id && !isLayerVisible(this.game.mapLayers, id, this.game.mode)) {
      this.clearPreview();
    }
    this.game.save();
    this._syncLayers();
    this.redraw();
  }

  open() {
    const { world, mode, focus } = this.game;
    this.view = new MapView(
      travelBounds(world, mode),
      this.canvas.clientWidth,
      this.canvas.clientHeight,
      focus.x,
      focus.z,
    );
    if (this.aerial) {
      const low = QUALITY.groundTex === 256;
      this.aerial.maxRequests = low ? 2 : 4;
      this.aerial.capacity = low ? 16 : 36;
      this.aerial.maxBlocks = low ? 16 : 24;
    }
    this._aerialNotice = '';
    clearTimeout(this._aerialNoticeTimer);
    this.notify('');
    this.clearPreview();
    this.search.clearResults();
    this._syncLayers();
    this._syncMapStyle(null);
    el('map-mode').textContent = { foot: 'Pěšky', bike: 'Na kole', car: 'Autem', heli: 'Vrtulníkem', transit: 'MHD' }[
      mode
    ];
    this.render();
  }

  clearPreview() {
    this.selected = null;
    this.preview = null;
    this.padSelection = null;
    el('map-selection').hidden = true;
  }

  close() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this._aerialNotice = '';
    clearTimeout(this._aerialNoticeTimer);
    this.notify('');
    this.preview = null;
    this.pointers.clear();
    this.aerial?.clear();
    el('bigmap-query').value = '';
    this.search.clearResults();
    this.onClose?.();
  }

  render() {
    el('map-cancel').hidden = !this.game.jobs.waypoint;
    this._syncLayers();
    const progress = el('map-progress');
    if (progress) progress.textContent = landmarkProgress(this.game.jobs.landmarks).text;
    const exploredEl = el('map-explored-progress');
    if (exploredEl && this.game.exploration) {
      const exp = this.game.exploration.stats();
      const pl = this.game.exploration.placeProgress(this.places);
      exploredEl.textContent = `Území ${exp.label} · Obce ${pl.visited} / ${pl.total}`;
    }
    const pursuitText = formatPursuitStatus(this.game.wanted, this.game.pursuitOffence);
    const pursuitEl = el('map-pursuit');
    if (pursuitEl) {
      pursuitEl.textContent = pursuitText;
      pursuitEl.hidden = !pursuitText;
    }
    const patrolKey = el('map-key-patrol');
    if (patrolKey) patrolKey.hidden = !pursuitText;
    if (this.selected) this._syncFastTravel(this.selected, insideMap(this.view.area, this.selected.x, this.selected.z));
    const { jobs, mode } = this.game;
    el('map-route-status').textContent =
      jobs.waypoint || jobs.job?.type === 'pizza'
        ? mode === 'bike'
          ? jobs.cycling.status
          : jobs.roadStatus || jobs.walking.status || ''
        : '';
    el('map-key-cycling').hidden = mode !== 'bike';
    const aerialState = drawAreaMap(this.canvas, this.game, this.view, this.selected, this.preview);
    this.lastAerialState = aerialState;
    if (
      (this.game.mapStyle !== 'aerial' || this.game.orthophotoEnabled === false || !aerialAllowed()) &&
      this.aerial?.inflight?.size
    ) {
      this.aerial.sync([]);
    }
    this._syncMapStyle(aerialState);
    const arrow = el('map-phone-arrow'),
      status = el('map-phone-status');
    arrow.hidden = status.hidden = !this.phoneDirection;
    if (this.phoneDirection) {
      const { x, y, angle } = arrowOnEdge(this.view, this.phoneDirection);
      arrow.style.left = x + 'px';
      arrow.style.top = y + 'px';
      arrow.style.transform = 'translate(-50%, -50%) rotate(' + angle + 'rad)';
      const message =
        'Poslední zjištěná poloha telefonu je mimo mapu. Šipka míří ' +
        directions[(Math.round(angle / (Math.PI / 4)) + 8) % 8] +
        '.' +
        (this.phoneSaveError ? ' ' + this.phoneSaveError : '');
      if (status.textContent !== message) status.textContent = message;
    }
    const length = 86 / this.view.scale;
    const magnitude = 10 ** Math.floor(Math.log10(length));
    const metres = ([5, 2, 1].find((n) => n * magnitude <= length) ?? 1) * magnitude;
    const bar = el('map-scale');
    bar.textContent = formatMapDistance(metres);
    bar.style.width = metres * this.view.scale + 'px';
  }

  redraw() {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        if (this.game.mapOpen) this.render();
      });
  }

  _renderCard(card) {
    el('map-name').textContent = card.title;
    el('map-distance').textContent = card.summary;
    const badge = el('map-badge');
    if (badge) {
      badge.textContent = card.badge;
      badge.dataset.tone = card.badgeTone || '';
      badge.hidden = !card.badge;
    }
    const detail = el('map-detail');
    if (detail) {
      detail.textContent = card.detail;
      detail.hidden = !card.detail;
    }
    const departures = el('map-departures');
    if (departures) {
      departures.replaceChildren();
      for (const row of card.rows) {
        const li = document.createElement('li');
        const line = document.createElement('span');
        line.className = `map-dep-line map-dep-${row.type}`;
        line.textContent = row.ref;
        const dest = document.createElement('span');
        dest.className = 'map-dep-dest';
        dest.textContent = row.destination;
        const time = document.createElement('span');
        time.className = row.boarding ? 'map-dep-time is-boarding' : 'map-dep-time';
        time.textContent = row.timeText;
        li.append(line, dest, time);
        departures.append(li);
      }
      departures.hidden = !card.rows.length;
    }
    const access = el('map-access');
    access.textContent = card.access;
    access.hidden = !card.access;
    el('map-go').textContent = card.goLabel || 'Navigovat sem';
  }

  select(place, center = false) {
    const { world, focus } = this.game;
    if (insideMap(this.view.area, place.x, place.z) && !place.name) {
      const nearest = pickMapTarget(place, {
        scale: this.view.scale,
        mode: this.game.mode,
        layers: this.game.mapLayers,
        sites: this.sites,
        landmarks: this.game.jobs.landmarks,
        helis: this.game.helis,
        ownedCar: this.game.garage?.active,
        timetable: this.game.transit.timetable,
        transitVehicles: this.game.transit.vehicles,
      });
      if (nearest) place = nearest;
      else {
        const road = world.nearestRoad(place.x, place.z, 18);
        place.name = (road && world.roadNames[world.r.name[road.road]]) || 'Vybrané místo';
      }
    }
    const approach =
      place.bike || place.transitVehicle
        ? null
        : (place.walk ?? (!place.stop && world.meta.walkingApproaches?.[place.name]));
    if (approach) place = { ...place, x: approach.at(-2), z: approach.at(-1), walk: approach };
    const navTarget =
      place.transitVehicle && place.nextStop
        ? { x: place.nextStop.x, z: place.nextStop.z, name: place.nextStop.name, stop: true, exact: true }
        : place;
    const allowed = insideMap(this.view.area, navTarget.x, navTarget.z);
    this.selected = place;
    this.preview = allowed ? computeRoutePreview(world, focus, navTarget, this.game.mode) : null;
    if (center) this.view.home(place.x, place.z);
    el('map-selection').hidden = false;
    const card = buildPlaceCard(place, {
      allowed,
      focus,
      landmarks: this.game.jobs.landmarks,
      stats: this.game.stats,
      garage: this.game.garage,
      bikes: this.game.bikes,
      timetable: this.game.transit.timetable,
      clock: this.game.clock,
      liveTransit: this.game.transit.active,
      preview: this.preview,
    });
    this._renderCard(card);
    const atGarage = allowed && place.garage && this.game.garage.near;
    el('map-go').hidden = !allowed || atGarage;
    el('btn-garage').hidden = !atGarage;
    this._syncFastTravel(place, allowed);
    if (document.activeElement === document.body || document.activeElement === el('bigmap-query')) {
      this.canvas.focus({ preventScroll: true });
    }
    this.redraw();
  }

  focusPad() {
    markPadFocus();
    this.canvas.focus({ preventScroll: true });
  }

  updatePad(pad, dt) {
    if (pad.pressed & PAD.east && this.search.hasResults()) {
      this.search.clearResults();
      this.focusPad();
      return;
    }
    if (pad.pressed & (PAD.east | PAD.view | PAD.menu)) {
      this.game.toggleMap(false);
      return;
    }
    const { view } = this;
    const zoom = Number(Boolean(pad.held & PAD.rightBumper)) - Number(Boolean(pad.held & PAD.leftBumper));
    if (pad.x || pad.y || zoom) {
      this.focusPad();
      view.move(-360 * pad.x * dt, 360 * pad.y * dt);
      if (zoom) view.zoom(Math.exp(zoom * dt * 1.65));
      this.redraw();
    }
    if (pad.pressed & PAD.north) {
      el('map-home').click();
      this.focusPad();
      return;
    }
    const go = () => {
      const button = ['map-go', 'btn-garage'].map(el).find(visibleControl);
      button?.click();
    };
    if (pad.pressed & PAD.rightStick) {
      this._fastTravelSelected();
      return;
    }
    if (pad.pressed & PAD.west) {
      go();
      return;
    }
    navigatePad(el('bigmap'), pad, (current) => {
      if (current && current !== this.canvas) return;
      this.focusPad();
      const { x, z } = view;
      const previous = this.padSelection;
      if (previous?.x === x && previous.z === z && previous.place === this.selected) go();
      else {
        this.select({ x, z });
        this.padSelection = { x, z, place: this.selected };
      }
    });
  }

  bindGestures() {
    const canvas = this.canvas,
      points = this.pointers;
    const local = (event) => {
      const rect = canvas.getBoundingClientRect();
      return [event.clientX - rect.left, event.clientY - rect.top];
    };
    const pair = () => {
      const [a, b] = points.values();
      return { u: (a[0] + b[0]) / 2, v: (a[1] + b[1]) / 2, span: Math.hypot(a[0] - b[0], a[1] - b[1]) };
    };
    el('bigmap').addEventListener(
      'keydown',
      (event) => {
        if (
          event.key.toLowerCase() !== 't' ||
          event.repeat ||
          event.isComposing ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey
        )
          return;
        if (event.target.closest('input, textarea, select, [contenteditable]')) return;
        event.preventDefault();
        this._fastTravelSelected();
      },
      true,
    );
    canvas.addEventListener('keydown', (event) => {
      const arrows = { ArrowLeft: [70, 0], ArrowRight: [-70, 0], ArrowUp: [0, 70], ArrowDown: [0, -70] };
      if (arrows[event.key]) this.view.move(...arrows[event.key]);
      else if (event.key === 'Enter') this.select({ x: this.view.x, z: this.view.z });
      else return;
      event.preventDefault();
      event.stopPropagation();
      this.redraw();
    });
    canvas.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? canvas.clientHeight : 1;
        this.view.zoom(Math.exp(-Math.max(-600, Math.min(600, event.deltaY * unit)) * 0.002), ...local(event));
        this.redraw();
      },
      { passive: false },
    );
    canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (this.search.hasResults()) this.search.clearResults();
      canvas.setPointerCapture(event.pointerId);
      const position = local(event);
      if (!points.size) {
        this.start = position;
        this.dragged = false;
      } else this.dragged = true;
      points.set(event.pointerId, position);
    });
    canvas.addEventListener('pointermove', (event) => {
      const previous = points.get(event.pointerId);
      if (!previous) return;
      const pos = local(event);
      if (points.size === 1) {
        if (!this.dragged && Math.hypot(pos[0] - this.start[0], pos[1] - this.start[1]) < 5) return;
        this.dragged = true;
        this.view.move(pos[0] - previous[0], pos[1] - previous[1]);
        points.set(event.pointerId, pos);
      } else {
        const before = pair();
        points.set(event.pointerId, pos);
        const after = pair();
        if (before.span > 1 && after.span > 1) this.view.zoom(after.span / before.span, before.u, before.v);
        this.view.move(after.u - before.u, after.v - before.v);
      }
      this.redraw();
    });
    canvas.addEventListener('pointerup', (event) => {
      if (!points.delete(event.pointerId)) return;
      if (!this.dragged && points.size === 0) this.select(this.view.world(...local(event)));
    });
    for (const type of ['pointercancel', 'lostpointercapture'])
      canvas.addEventListener(type, (event) => {
        if (points.delete(event.pointerId)) this.dragged = true;
      });
  }
}
