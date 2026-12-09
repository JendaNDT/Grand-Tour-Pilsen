import { appendModelPart } from './street-models.js';

// Rozměry vlastních herních modelů v metrech. Impulsy slouží jen pro herní mechaniku.
export const STREET_MODELS = {
  bench: { width: 1.65, depth: 0.6, height: 0.86, impulse: 3000 },
  bin: { width: 0.48, depth: 0.48, height: 0.88, impulse: 800 },
  rack: { width: 0.82, depth: 0.2, height: 0.84, impulse: 3200 },
  post: { width: 0.15, depth: 0.15, height: 0.8, impulse: 3800 },
  platformGuide: { width: 2.36, depth: 0.12, height: 2.75, impulse: 3800 },
  platformSign: { width: 0.68, depth: 0.12, height: 2.75, impulse: 3800 },
  shelter: { width: 3.0, depth: 1.05, height: 2.35, impulse: Infinity },
};

export function streetCorners(x, y, z, yaw, width, depth) {
  const dx = Math.cos(yaw),
    dz = Math.sin(yaw);
  return [
    [-1, -1],
    [-1, 1],
    [1, 1],
    [1, -1],
  ].map(([a, b]) => [
    x + (dx * a * width) / 2 - (dz * b * depth) / 2,
    y,
    z + (dz * a * width) / 2 + (dx * b * depth) / 2,
  ]);
}

export function streetFixtures(item, world, groundY) {
  const model = STREET_MODELS[item.kind];
  if (!model) return [];
  const { x, z, yaw } = item,
    y = groundY ?? world.heightAt(x, z),
    tile = world.chunkIndex(x, z);
  const part = (piece, across, along, width, depth, bottom, height, impulse) => {
    const px = x + across * Math.cos(yaw) - along * Math.sin(yaw);
    const pz = z + across * Math.sin(yaw) + along * Math.cos(yaw);
    return {
      id: 'street/' + tile + '/' + item.id + '/' + piece,
      kind: item.kind,
      piece,
      tile,
      yaw,
      x: px,
      y: y + bottom,
      z: pz,
      width,
      depth,
      height,
      impulse,
      corners: streetCorners(px, y + bottom, pz, yaw, width, depth),
    };
  };
  if (item.kind === 'platformSign' || item.kind === 'platformGuide') {
    const sign = part('oznacnik', 0, 0, model.width, model.depth, 0, model.height, model.impulse);
    if (item.kind === 'platformGuide') {
      sign.left = item.left;
      sign.right = item.right;
    } else sign.number = item.number;
    return [sign];
  }
  if (item.kind !== 'shelter') return [part(item.kind, 0, 0, model.width, model.depth, 0, model.height, model.impulse)];
  const pieces = [
    part('stojka-l', -1.43, 0.45, 0.1, 0.1, 0, 2.3, Infinity),
    part('stojka-p', 1.43, 0.45, 0.1, 0.1, 0, 2.3, Infinity),
    part('strecha', 0, 0, 3, 1.05, 2.3, 0.05, Infinity),
    part('sklo', 0, 0.45, 2.73, 0.05, 0.24, 1.98, 600),
  ];
  // Počátek modelu z Blenderu (na zemi uprostřed půdorysu), ke kterému se kreslí všechny díly.
  for (const piece of pieces) piece.origin = [x, y, z];
  return pieces;
}

// Načtené modely z Blenderu podle druhu vybavení: { shelter: Map(díl → trojúhelníky) }.
let streetModels = {};

/** Nastaví modely z Blenderu. Bez modelu (null, chyba načtení, ?modely=0) se kreslí původní kvádry. */
export function installStreetModels(models) {
  streetModels = models ?? {};
}

// Číslice jsou součástí společné sítě mobiliáře, včetně uvolněného označníku po nárazu.
const platformDigits = {
  1: [
    [0, 0, 0.08, 0.43],
    [-0.05, 0.17, 0.1, 0.07],
  ],
  2: [
    [0, 0.18, 0.29, 0.07],
    [0.11, 0.09, 0.07, 0.18],
    [0, 0, 0.29, 0.07],
    [-0.11, -0.09, 0.07, 0.18],
    [0, -0.18, 0.29, 0.07],
  ],
  3: [
    [0, 0.18, 0.29, 0.07],
    [0.11, 0, 0.07, 0.39],
    [0, 0, 0.26, 0.07],
    [0, -0.18, 0.29, 0.07],
  ],
  4: [
    [-0.11, 0.1, 0.07, 0.22],
    [0, 0, 0.29, 0.07],
    [0.11, 0, 0.07, 0.43],
  ],
};

function drawPlatformNumber(solid, f) {
  const dx = Math.cos(f.yaw),
    dz = Math.sin(f.yaw);
  for (const side of [-1, 1]) {
    const point = (u, v, depth = 0.065) => [
      f.x + side * (dx * u - dz * depth),
      f.y + 2.37 + v,
      f.z + side * (dz * u + dx * depth),
    ];
    const ink = [0.98, 0.98, 0.95];
    const digit = (number, offset, color) => {
      for (const [u, v, width, height] of platformDigits[number]) {
        const left = offset + u - width / 2,
          right = left + width;
        const bottom = v - height / 2,
          top = bottom + height;
        solid.quad(point(left, bottom), point(right, bottom), point(right, top), point(left, top), color);
      }
    };
    if (f.kind === 'platformSign') {
      digit(f.number, 0, ink);
      continue;
    }
    // Při pohledu zezadu se vymění cíle šipek, čísla zůstanou čitelná.
    const groups = side === 1 ? [f.left, f.right] : [f.right, f.left];
    for (const [i, direction] of [-1, 1].entries()) {
      for (const [j, number] of groups[i].entries()) {
        const center = direction * 0.52 + (j - 0.5) * 0.44;
        const tile = (u, v) => point(center + u, v, 0.062);
        solid.quad(tile(-0.19, -0.245), tile(0.19, -0.245), tile(0.19, 0.245), tile(-0.19, 0.245), ink);
        digit(number, center, [0.018, 0.055, 0.14]);
      }
      const tip = direction * 1.14,
        tail = direction * 0.98;
      solid.quad(point(tail, -0.13), point(tip, 0), point(tail, 0.13), point(tail, 0.13), ink);
    }
  }
}

const wood = [0.39, 0.205, 0.084],
  metal = [0.17, 0.19, 0.2],
  glass = [0.46, 0.64, 0.68];
export function drawStreetFixture(solid, f, detailed = true) {
  const model = detailed && f.origin ? streetModels[f.kind]?.get(f.piece) : null;
  if (model) {
    appendModelPart(solid, model, f.origin, f.yaw);
    return;
  }
  const part = (across, along, width, depth, y0, height, color) => {
    const dx = Math.cos(f.yaw),
      dz = Math.sin(f.yaw);
    const base = streetCorners(
      f.x + dx * across - dz * along,
      f.y + y0,
      f.z + dz * across + dx * along,
      f.yaw,
      width,
      depth,
    );
    const top = base.map(([x, y, z]) => [x, y + height, z]);
    solid.quad(...top, color);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      solid.quad(base[i], base[j], top[j], top[i], color, 0.85);
    }
  };
  if (f.kind === 'strouhaRail') {
    for (const u of [-f.width / 2 + 0.04, f.width / 2 - 0.04]) part(u, 0, 0.052, 0.058, 0, 1.03, metal);
    part(0, 0, f.width, 0.078, 0.985, 0.06, wood);
    for (const h of [0.32, 0.61, 0.83]) part(0, 0, f.width, 0.026, h, 0.026, metal);
  } else if (f.kind === 'theatreGlass') {
    part(0, 0, f.width, 0.035, 0.06, 1.0, glass);
    part(0, 0, f.width, 0.095, 1.06, 0.06, metal);
    part(-f.width / 2 + 0.035, 0, 0.07, 0.085, 0, 1.07, metal);
  } else if (f.kind === 'balustrade') {
    const stone = [0.78, 0.66, 0.48],
      dx = Math.cos(f.yaw),
      dz = Math.sin(f.yaw);
    part(0, 0, f.width, 0.3, 0, 0.14, stone);
    part(0, 0, f.width, 0.36, 0.81, 0.18, stone);
    const count = Math.ceil(f.width / 0.55);
    const profile = [
      [0.14, 0.12],
      [0.38, 0.072],
      [0.53, 0.135],
      [0.7, 0.068],
      [0.82, 0.11],
    ];
    for (let i = 0; i < count; i++) {
      const along = ((i + 0.5) / count - 0.5) * f.width;
      const vertex = ([h, r], j) => [
        f.x + along * dx + r * Math.cos((j * Math.PI) / 3),
        f.y + h,
        f.z + along * dz + r * Math.sin((j * Math.PI) / 3),
      ];
      for (let k = 1; k < profile.length; k++)
        for (let j = 0; j < 6; j++) {
          solid.quad(
            vertex(profile[k - 1], j),
            vertex(profile[k], j),
            vertex(profile[k], j + 1),
            vertex(profile[k - 1], j + 1),
            stone,
          );
        }
    }
  } else if (f.kind === 'platformSign' || f.kind === 'platformGuide') {
    part(0, 0, 0.09, 0.09, 0, 2.04, metal);
    part(0, 0, f.width, f.depth, 2.04, 0.71, [0.018, 0.082, 0.2]);
    part(0, 0, f.width, f.depth + 0.003, 2.65, 0.065, [0.12, 0.62, 0.68]);
    drawPlatformNumber(solid, f);
  } else if (f.kind === 'bench') {
    for (const offset of [-0.6, 0.6]) part(offset, 0, 0.11, 0.48, 0, 0.42, metal);
    if (!detailed) part(0, 0, 1.65, 0.55, 0.42, 0.07, wood);
    else for (const offset of [-0.2, 0, 0.2]) part(0, offset, 1.65, 0.16, 0.42, 0.07, wood);
    if (detailed) for (const offset of [-0.64, 0.64]) part(offset, 0.24, 0.055, 0.055, 0.46, 0.39, metal);
    part(0, 0.24, 1.65, 0.07, 0.65, 0.21, wood);
  } else if (f.kind === 'rack') {
    for (const offset of [-0.37, 0.37]) part(offset, 0, 0.07, 0.08, 0, 0.84, metal);
    part(0, 0, 0.82, 0.08, 0.77, 0.07, metal);
  } else if (f.kind === 'bin' && detailed) {
    part(0, 0, 0.36, 0.36, 0, 0.17, metal);
    part(0, 0, 0.48, 0.48, 0.17, 0.61, [0.18, 0.25, 0.23]);
    part(0, 0, 0.48, 0.48, 0.85, 0.03, metal);
  } else {
    part(0, 0, f.width, f.depth, 0, f.height, f.piece === 'sklo' ? glass : metal);
  }
}

export function installStreetPaving(world, patches) {
  const touched = new Set();
  for (const patch of patches) {
    const xs = patch.outline.map((p) => p[0]),
      zs = patch.outline.map((p) => p[1]);
    const first = world.chunkIndex(Math.min(...xs), Math.min(...zs));
    const last = world.chunkIndex(Math.max(...xs), Math.max(...zs));
    if (first < 0 || last < 0) continue;
    for (let z = Math.floor(first / world.cols); z <= Math.floor(last / world.cols); z++) {
      for (let x = first % world.cols; x <= last % world.cols; x++) {
        const ci = z * world.cols + x;
        if (!world.streetPaving.has(ci)) world.streetPaving.set(ci, []);
        world.streetPaving.get(ci).push(patch);
        touched.add(ci);
      }
    }
  }
  for (const ci of touched) world.refreshStreetGround?.(ci);
}

export function paintStreetPaving(ctx, patches) {
  for (const patch of patches ?? []) {
    ctx.save();
    ctx.beginPath();
    patch.outline.forEach(([x, z], i) => (i ? ctx.lineTo(x, z) : ctx.moveTo(x, z)));
    ctx.closePath();
    ctx.clip();
    ctx.fillStyle = '#aca79c';
    ctx.fill();
    const xs = patch.outline.map((p) => p[0]),
      zs = patch.outline.map((p) => p[1]);
    const x0 = Math.floor(Math.min(...xs)),
      x1 = Math.ceil(Math.max(...xs));
    const z0 = Math.floor(Math.min(...zs)),
      z1 = Math.ceil(Math.max(...zs));
    ctx.fillStyle = '#8c887e';
    for (let row = 0; z0 + row * 0.55 < z1; row++) {
      const z = z0 + row * 0.55;
      ctx.fillRect(x0, z, x1 - x0, 0.045);
      for (let x = x0 + (row % 2) * 0.45; x < x1; x += 0.9) ctx.fillRect(x, z, 0.045, 0.55);
    }
    ctx.restore();
  }
}
