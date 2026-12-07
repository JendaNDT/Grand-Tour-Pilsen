import { CHUNK, DRIVABLE_MAX, RC, RF } from '../config.js';
import { insideMap } from './map-view.js';
import { isLayerVisible } from './map-layers.js';
import { aerialAllowed, visibleOrthophotoBlocks } from './map-aerial.js';
import { TRANSIT_COLORS, collectPolicePatrols, collectTransitVehicles } from './map-live.js';
import {
  ICON_COLORS,
  drawActivityIcon,
  drawBikeIcon,
  drawDot,
  drawGarageIcon,
  drawHeliIcon,
  drawLandmarkIcon,
  drawOwnedCarIcon,
  drawPedestrianSign,
  drawPlayerArrow,
  drawPoliceIcon,
  drawPolicePatrolIcon,
  drawSelectionRing,
  drawTransitStopIcon,
  drawTransitVehicleIcon,
} from './map-icons.js';

function eachChunk(world, near, far, draw) {
  const left = Math.max(0, Math.floor((near.x - world.minX) / CHUNK) - 1);
  const top = Math.max(0, Math.floor((near.z - world.minZ) / CHUNK) - 1);
  const right = Math.min(world.cols - 1, Math.floor((far.x - world.minX) / CHUNK) + 1);
  const bottom = Math.min(world.rows - 1, Math.floor((far.z - world.minZ) / CHUNK) + 1);
  for (let z = top; z <= bottom; z++) for (let x = left; x <= right; x++) draw(z * world.cols + x);
}

function drawBoundary(g, view) {
  const a = view.area;
  const [x, y] = view.screen(a.minX, a.minZ);
  const w = (a.maxX - a.minX) * view.scale,
    h = (a.maxZ - a.minZ) * view.scale;
  if (x < -2 && y < -2 && x + w > view.width + 2 && y + h > view.height + 2) return;
  g.save();
  g.beginPath();
  g.rect(0, 0, view.width, view.height);
  g.rect(x, y, w, h);
  g.clip('evenodd');
  g.fillStyle = '#1a252de0';
  g.fillRect(0, 0, view.width, view.height);
  g.beginPath();
  for (let i = -view.height; i < view.width; i += 11) {
    g.moveTo(i, view.height);
    g.lineTo(i + view.height, 0);
  }
  g.lineWidth = 1;
  g.strokeStyle = '#394751';
  g.stroke();
  g.restore();
  g.strokeStyle = '#efbb78';
  g.lineWidth = 2;
  g.strokeRect(x, y, w, h);
}

// Plochy viditelných dlaždic seřazené podle čísla, aby se překrývaly stejně jako dřív. Při tažení mapy
// se rozsah dlaždic mění jen občas, takže se seznam i jeho třídění neopakuje v každém snímku.
const landCache = new WeakMap();

export function visibleLand(tiles, minX, maxX, minZ, maxZ) {
  const key = `${minX},${maxX},${minZ},${maxZ}`;
  const cached = landCache.get(tiles);
  if (cached?.key === key) return cached.ids;
  const land = new Set();
  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      for (const id of tiles.land[z * tiles.cols + x] ?? []) land.add(id);
    }
  }
  const ids = [...land].sort((a, b) => a - b);
  landCache.set(tiles, { key, ids });
  return ids;
}

function drawBaseLayer(g, world, hud, near, far, view, detailed) {
  const { width, height, scale } = view;
  const tiles = hud.tiles,
    T = tiles.T;
  if (detailed && scale >= 0.7) {
    // Při přiblížení kreslíme obrysy přímo z vrcholů, aby zůstaly ostré i na telefonu.
    const minZ = Math.max(0, Math.floor((near.z - world.minZ) / T));
    const maxZ = Math.min(tiles.rows - 1, Math.floor((far.z - world.minZ) / T));
    const minX = Math.max(0, Math.floor((near.x - world.minX) / T));
    const maxX = Math.min(tiles.cols - 1, Math.floor((far.x - world.minX) / T));
    g.fillStyle = '#2b353e';
    g.fillRect(near.x, near.z, width / scale, height / scale);
    tiles.drawLayers(g, visibleLand(tiles, minX, maxX, minZ, maxZ), (draw) => eachChunk(world, near, far, draw));
    return;
  }
  if (detailed) {
    tiles.budget = 40;
    for (let tz = Math.floor((near.z - world.minZ) / T); tz <= Math.floor((far.z - world.minZ) / T); tz++) {
      for (let tx = Math.floor((near.x - world.minX) / T); tx <= Math.floor((far.x - world.minX) / T); tx++) {
        const tile = tiles.get(tx, tz);
        if (tile) g.drawImage(tile, world.minX + tx * T, world.minZ + tz * T, T + 0.4 / scale, T + 0.4 / scale);
      }
    }
    return;
  }
  const w = world.playMaxX - world.playMinX,
    h = world.playMaxZ - world.playMinZ;
  hud.big ??= hud._bigBase(1800, Math.round((1800 * h) / w));
  g.drawImage(hud.big.cv, world.playMinX, world.playMinZ, w, h);
}

function drawAerialLayer(g, world, aerial, screenBounds, scale) {
  if (!aerial?.available) return { active: false, zoomedOut: false, drawn: 0 };
  const selection = visibleOrthophotoBlocks(screenBounds, world, aerial.maxBlocks);
  if (selection.zoomedOut) {
    aerial.sync([]);
    return { active: false, zoomedOut: true, drawn: 0 };
  }
  aerial.sync(selection.blocks.map((block) => block.key));
  const pad = 0.5 / scale;
  const smooth = g.imageSmoothingEnabled;
  g.imageSmoothingEnabled = true;
  let drawn = 0;
  for (const block of selection.blocks) {
    const bitmap = aerial.getBitmap(block.key);
    if (!bitmap) continue;
    g.drawImage(bitmap, block.x, block.z, block.size + pad, block.size + pad);
    drawn++;
  }
  g.imageSmoothingEnabled = smooth;
  if (drawn > 0) {
    // Lehké ztmavení (~16 %) zachová živost leteckého snímku a zvýší čitelnost tras, ikon a popisků.
    g.fillStyle = 'rgba(14, 24, 32, 0.16)';
    g.fillRect(
      screenBounds.minX,
      screenBounds.minZ,
      screenBounds.maxX - screenBounds.minX,
      screenBounds.maxZ - screenBounds.minZ,
    );
  }
  return { active: drawn > 0, zoomedOut: false, drawn };
}

function roadStrokeStyle(cls, pedestrian, publicRoad, foot, aerial) {
  if (aerial) {
    if (pedestrian) return foot && publicRoad ? 'rgba(151, 214, 196, 0.58)' : 'rgba(98, 128, 122, 0.36)';
    if (!publicRoad) return 'rgba(116, 130, 144, 0.32)';
    return cls <= RC.TERTIARY_LINK ? 'rgba(244, 222, 168, 0.56)' : 'rgba(190, 206, 220, 0.28)';
  }
  if (pedestrian) return foot && publicRoad ? '#97ccbc' : '#627672';
  if (!publicRoad) return '#6b7683';
  return cls <= RC.TERTIARY_LINK ? '#ead5a7' : '#a4afbb';
}

function drawRoadsLayer(g, world, mode, near, far, screenBounds, scale, detailed, aerial = false) {
  const streetLabels = new Map(),
    signs = [];
  if (scale <= 0.085) return { streetLabels, signs };
  const foot = mode === 'foot';
  eachChunk(world, near, far, (ci) => {
    const pieces = world.rPieces[ci] ?? [];
    for (let j = 0; j < pieces.length; j += 3) {
      const id = pieces[j],
        start = pieces[j + 1],
        end = pieces[j + 2];
      const cls = world.r.cls[id],
        pedestrian = cls > DRIVABLE_MAX;
      const bridge = Boolean(world.r.flags[id] & RF.BRIDGE);
      if (!detailed && (pedestrian || cls > RC.RESIDENTIAL)) continue;
      const middle = (start + end) >> 1;
      const x = (world.rpx[middle] + world.rpx[end]) / 2,
        z = (world.rpz[middle] + world.rpz[end]) / 2;
      const name = world.roadNames[world.r.name[id]];
      if (name && insideMap(screenBounds, x, z) && (!pedestrian || foot) && (detailed || cls <= RC.TERTIARY_LINK)) {
        if (!streetLabels.has(name)) streetLabels.set(name, { x, z, name, cls });
      }
      if (detailed && (pedestrian || !foot || bridge)) {
        const publicRoad = !(world.r.flags[id] & RF.PRIVATE);
        if (aerial && !pedestrian && !bridge && cls > RC.RESIDENTIAL) continue;
        g.strokeStyle = roadStrokeStyle(cls, pedestrian, publicRoad, foot, aerial);
        const widthFactor = aerial ? 0.42 : 0.65;
        g.lineWidth = pedestrian ? Math.max(1.4 / scale, 1.55) : Math.max(1.1 / scale, world.r.w[id] * widthFactor);
        g.setLineDash(pedestrian && !bridge ? [2.5 / scale, 2 / scale] : []);
        g.beginPath();
        g.moveTo(world.rpx[start], world.rpz[start]);
        for (let k = start + 1; k <= end; k++) g.lineTo(world.rpx[k], world.rpz[k]);
        g.stroke();
        g.setLineDash([]);
        if (bridge && pedestrian && scale >= 0.8 && insideMap(screenBounds, x, z)) signs.push([x, z]);
      }
    }
    if (foot && detailed && scale > 0.8) {
      g.strokeStyle = '#e9eee6';
      g.lineWidth = 2 / scale;
      g.setLineDash([2 / scale, 2 / scale]);
      for (const c of world.traffic.chunks.get(ci)?.crossings ?? []) {
        g.beginPath();
        g.moveTo(...c.a);
        g.lineTo(...c.b);
        g.stroke();
      }
      g.setLineDash([]);
    }
  });
  const bridge = world.sady?.solids.find((site) => site.id === 'lavka');
  if (detailed && bridge) {
    const dx = (Math.cos(bridge.angle) * bridge.length) / 2,
      dz = (Math.sin(bridge.angle) * bridge.length) / 2;
    g.strokeStyle = '#a5d1bd';
    g.lineWidth = Math.max(2 / scale, bridge.width);
    g.beginPath();
    g.moveTo(bridge.x - dx, bridge.z - dz);
    g.lineTo(bridge.x + dx, bridge.z + dz);
    g.stroke();
    if (scale >= 0.8) signs.unshift([bridge.x, bridge.z]);
  }
  return { streetLabels, signs };
}

// Šířky popisků se nemění, a tak se měří jednou a pamatují si mezi snímky. Měření textu je při tažení
// mapy nejdražší část popisků: na každý z desítek popisků v každém snímku.
const labelWidths = new Map();
const LABEL_WIDTHS_MAX = 4000;

export function labelWidth(g, font, name) {
  const key = font + '|' + name;
  let width = labelWidths.get(key);
  if (width === undefined) {
    g.font = font;
    width = g.measureText(name).width;
    if (labelWidths.size >= LABEL_WIDTHS_MAX) labelWidths.clear();
    labelWidths.set(key, width);
  }
  return width;
}

export function makeLabelPlacer(g, view, aerial = false) {
  const occupied = [];
  const { width, height } = view;
  return (x, z, name, size, color, offset = -10) => {
    const [u, v] = view.screen(x, z),
      baseline = v + offset;
    if (u < 0 || u > width || baseline < size || baseline > height - 6) return;
    const font = '600 ' + size + 'px system-ui';
    const half = labelWidth(g, font, name) / 2 + 4,
      box = [u - half, baseline - size - 2, u + half, baseline + 3];
    if (
      box[0] < 1 ||
      box[2] > width ||
      occupied.some((b) => box[0] < b[2] && box[2] > b[0] && box[1] < b[3] && box[3] > b[1])
    ) {
      return;
    }
    occupied.push(box);
    // Písmo se nastaví až u popisku, který se opravdu nakreslí; zamítnuté ho nepotřebují.
    g.font = font;
    g.textAlign = 'center';
    g.strokeStyle = aerial ? '#0b141b' : '#182229';
    g.lineWidth = aerial ? 4.4 : 3.2;
    g.lineJoin = 'round';
    g.strokeText(name, u, baseline);
    g.fillStyle = color;
    g.fillText(name, u, baseline);
  };
}

function drawTransitLayer(g, game, view, screenBounds, label, selected) {
  const { scale } = view;
  if (scale >= 0.45) {
    const placedStops = [];
    for (const [name, x, z] of game.transit.timetable.stops) {
      if (!insideMap(screenBounds, x, z)) continue;
      const [u, y] = view.screen(x, z);
      if (placedStops.some(([px, py]) => Math.hypot(px - u, py - y) < 18)) continue;
      placedStops.push([u, y]);
      drawTransitStopIcon(g, u, y);
      if (scale >= 0.9) label(x, z, name, 11, '#b8ecf7', -9);
    }
  }
  const vehicles = collectTransitVehicles(game.transit.vehicles, screenBounds);
  const compact = scale < 0.14;
  const minGap = compact ? 7 : 18;
  const placed = [];
  let selectedItem = null;
  for (const item of vehicles) {
    const isSelected = Boolean(selected?.transitVehicle && selected.vehicle === item.vehicle);
    if (isSelected) {
      selectedItem = item;
      continue;
    }
    const [u, y] = view.screen(item.x, item.z);
    if (!item.demo && placed.some(([px, py]) => Math.hypot(px - u, py - y) < minGap)) continue;
    placed.push([u, y]);
    drawTransitVehicleIcon(g, u, y, { type: item.type, ref: item.ref, yaw: item.yaw, compact });
  }
  if (selectedItem) {
    const [u, y] = view.screen(selectedItem.x, selectedItem.z);
    drawTransitVehicleIcon(g, u, y, {
      type: selectedItem.type,
      ref: selectedItem.ref,
      yaw: selectedItem.yaw,
      compact,
      selected: true,
    });
  }
}

function drawSitesAndIcons(g, game, view, screenBounds, detailed, label, selected) {
  const { scale } = view;
  const show = (id) => isLayerVisible(game.mapLayers, id, game.mode);

  if (show('transit')) drawTransitLayer(g, game, view, screenBounds, label, selected);

  if (show('landmarks')) {
    for (const m of game.jobs.landmarks) {
      if (!insideMap(screenBounds, m.x, m.z)) continue;
      const [u, v] = view.screen(m.x, m.z);
      drawLandmarkIcon(g, u, v, m.found, detailed || scale > 0.14);
      if (detailed || (m.found && scale > 0.14)) label(m.x, m.z, m.name, 12, m.found ? '#f7dfa0' : '#d5e0e6', -11);
    }
  }

  if (show('bikes')) {
    const compact = scale < 0.28;
    const placed = compact ? [] : null;
    for (const site of game.areaMap.sites) {
      if (!site.bike || !insideMap(screenBounds, site.x, site.z)) continue;
      const [u, v] = view.screen(site.x, site.z);
      if (placed) {
        if (placed.some(([px, py]) => Math.hypot(px - u, py - v) < 10)) continue;
        placed.push([u, v]);
      }
      drawBikeIcon(g, u, v, compact);
      if (scale > 0.28) label(site.x, site.z, site.name, 11, ICON_COLORS.bike, -11);
    }
  }

  if (show('police') && scale >= 0.08) {
    for (const site of game.areaMap.sites) {
      if (!site.police || !insideMap(screenBounds, site.x, site.z)) continue;
      const [u, v] = view.screen(site.x, site.z);
      drawPoliceIcon(g, u, v);
      if (scale >= 0.35) label(site.x, site.z, site.name, 11, '#c3e2ff', -11);
    }
  }

  if (scale >= 1.1) {
    for (const site of game.areaMap.sites) {
      if (!insideMap(screenBounds, site.x, site.z)) continue;
      if (site.walk || site.activity || site.bike || site.police || site.garage) continue;
      if (site.transit && !show('transit')) continue;
      const [u, v] = view.screen(site.x, site.z);
      drawDot(g, u, v, 3, '#afc2a7');
      label(site.x, site.z, site.name, 11, '#d5e5cf', -8);
    }
  }

  if (show('vehicles')) {
    for (const site of game.areaMap.sites) {
      if (!site.garage || !insideMap(screenBounds, site.x, site.z)) continue;
      const [u, v] = view.screen(site.x, site.z);
      drawGarageIcon(g, u, v);
      if (scale >= 0.14) label(site.x, site.z, site.name, 12, '#a7f0d9', -12);
    }
    const ownedCar = game.garage?.active;
    if (ownedCar && insideMap(screenBounds, ownedCar.x, ownedCar.z)) {
      const [u, v] = view.screen(ownedCar.x, ownedCar.z);
      drawOwnedCarIcon(g, u, v);
      if (scale >= 0.12) label(ownedCar.x, ownedCar.z, 'Moje auto', 12, '#a7f0d9', -12);
    }
    for (const h of game.helis) {
      if (!insideMap(screenBounds, h.x, h.z)) continue;
      const [u, v] = view.screen(h.x, h.z);
      drawHeliIcon(g, u, v);
      if (scale >= 0.16 && h.name) label(h.x, h.z, h.name, 11, '#bde7ff', -12);
    }
  }

  if (show('activities')) {
    for (const site of game.areaMap.sites) {
      if (!site.activity || !insideMap(screenBounds, site.x, site.z)) continue;
      const [u, v] = view.screen(site.x, site.z);
      drawActivityIcon(g, u, v, site);
      if (scale > 0.085) label(site.x, site.z, site.name, 12, ICON_COLORS.activity, -13);
    }
  }
}

function drawExplorationVeil(g, exploration) {
  if (!exploration || typeof document === 'undefined') return;
  let veil = exploration._veilCanvas;
  if (!veil) {
    veil = document.createElement('canvas');
    veil.width = exploration.cols;
    veil.height = exploration.rows;
    exploration._veilCanvas = veil;
    exploration._veilRevision = -1;
  }
  if (exploration._veilRevision !== exploration.revision) {
    const ctx = veil.getContext('2d');
    const img = exploration._veilImage ?? (exploration._veilImage = ctx.createImageData(veil.width, veil.height));
    const data = img.data;
    const { cols, rows } = exploration;
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const offset = (row * cols + col) * 4;
        if (exploration.isExplored(col, row)) {
          data[offset + 3] = 0;
        } else {
          data[offset] = 10;
          data[offset + 1] = 18;
          data[offset + 2] = 26;
          data[offset + 3] = 122;
        }
      }
    }
    ctx.putImageData(img, 0, 0);
    exploration._veilRevision = exploration.revision;
  }
  const smooth = g.imageSmoothingEnabled;
  g.imageSmoothingEnabled = true;
  g.drawImage(
    veil,
    exploration.minX,
    exploration.minZ,
    exploration.cols * exploration.cellSize,
    exploration.rows * exploration.cellSize,
  );
  g.imageSmoothingEnabled = smooth;
}

function drawTransitRouteHighlight(g, selected, scale) {
  const pts = selected?.transitVehicle ? selected.routePts : null;
  if (!pts || pts.length < 4) return;
  const palette = TRANSIT_COLORS[selected.type] ?? TRANSIT_COLORS.bus;
  g.save();
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = '#132028cc';
  g.lineWidth = 6 / scale;
  g.stroke();
  g.strokeStyle = palette.stroke;
  g.globalAlpha = 0.72;
  g.lineWidth = 3.2 / scale;
  g.stroke();
  g.restore();
}

function drawPolicePatrolsLayer(g, game, view, screenBounds) {
  const patrols = collectPolicePatrols(game.vehicles?.cars, game.wanted, screenBounds);
  for (const patrol of patrols) {
    const [u, v] = view.screen(patrol.x, patrol.z);
    drawPolicePatrolIcon(g, u, v, patrol.yaw);
  }
}

function drawPreviewRoute(g, preview, scale) {
  const pts = preview?.found ? preview.points : null;
  if (!pts || pts.length < 4) return;
  g.save();
  g.beginPath();
  g.moveTo(pts[0], pts[1]);
  for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  g.strokeStyle = '#15242ce0';
  g.lineWidth = 5 / scale;
  g.setLineDash([9 / scale, 6 / scale]);
  g.stroke();
  g.strokeStyle = '#7be3f5';
  g.lineWidth = 2.8 / scale;
  g.stroke();
  g.restore();
}

export function drawAreaMap(canvas, game, view, selected, preview = null) {
  const { world, hud, jobs, shifts, focus } = game,
    { width, height, scale } = view;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const pw = Math.round(width * dpr),
    ph = Math.round(height * dpr);
  if (canvas.width !== pw || canvas.height !== ph) {
    canvas.width = pw;
    canvas.height = ph;
  }
  const g = canvas.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.fillStyle = '#27333c';
  g.fillRect(0, 0, width, height);
  const near = view.world(0, 0),
    far = view.world(width, height);
  const screenBounds = { minX: near.x, minZ: near.z, maxX: far.x, maxZ: far.z };
  const T = hud.tiles.T;
  const visibleTiles = (width / (T * scale) + 2) * (height / (T * scale) + 2);
  const detailed = scale >= 0.7 || (scale >= 0.23 && visibleTiles <= 40);

  g.save();
  g.scale(scale, scale);
  g.translate(-near.x, -near.z);
  drawBaseLayer(g, world, hud, near, far, view, detailed);
  const wantAerial = game.mapStyle === 'aerial' && game.orthophotoEnabled !== false && aerialAllowed();
  const aerialState = wantAerial
    ? drawAerialLayer(g, world, game.areaMap?.aerial, screenBounds, scale)
    : { active: false, zoomedOut: false, drawn: 0 };
  const { streetLabels, signs } = drawRoadsLayer(
    g,
    world,
    game.mode,
    near,
    far,
    screenBounds,
    scale,
    detailed,
    aerialState.active,
  );
  if (isLayerVisible(game.mapLayers, 'exploration', game.mode)) drawExplorationVeil(g, game.exploration);
  drawTransitRouteHighlight(g, selected, scale);
  const route = shifts.active?.path ?? jobs.displayedRoad;
  if (route?.length >= 4) {
    g.beginPath();
    g.moveTo(focus.x, focus.z);
    for (let i = 0; i < route.length; i += 2) g.lineTo(route[i], route[i + 1]);
    g.strokeStyle = '#ffbf48';
    g.lineWidth = 3.5 / scale;
    g.lineJoin = 'round';
    g.stroke();
  }
  hud._drawWalk(g, jobs.displayedWalk, 1 / scale);
  hud._drawBike(g, jobs.displayedBike, 1 / scale);
  drawPreviewRoute(g, preview, scale);
  hud._drawClosures(g, 1 / scale);
  g.restore();

  drawBoundary(g, view);
  const label = makeLabelPlacer(g, view, aerialState.active);
  drawSitesAndIcons(g, game, view, screenBounds, detailed, label, selected);

  for (const [x, z, name, type] of game.areaMap.places) {
    if (!insideMap(screenBounds, x, z)) continue;
    if (type === 'city' || type === 'town') label(x, z, name, 16, '#fff4df', -8);
    else if (type === 'village' || (scale > 0.065 && type === 'suburb')) label(x, z, name, 13, '#e2ebe8', -8);
  }
  for (const road of [...streetLabels.values()].sort((a, b) => a.cls - b.cls)) {
    label(road.x, road.z, road.name, 11, '#e3e9eb', 4);
  }
  const icons = [];
  for (const [x, z] of signs) {
    const [u, v] = view.screen(x, z);
    if (!icons.some(([a, b]) => Math.hypot(a - u, b - v) < 20)) {
      drawPedestrianSign(g, u, v);
      icons.push([u, v]);
    }
  }
  for (const m of [...jobs.markers(), ...shifts.markers()]) {
    const [u, v] = view.screen(m.x, m.z);
    drawDot(g, u, v, 5, m.color);
  }
  drawPolicePatrolsLayer(g, game, view, screenBounds);
  const [px, pz] = view.screen(focus.x, focus.z);
  drawPlayerArrow(g, px, pz, focus.yaw || 0);
  if (selected) {
    const [u, v] = view.screen(selected.x, selected.z);
    drawSelectionRing(g, u, v);
  }
  return aerialState;
}
