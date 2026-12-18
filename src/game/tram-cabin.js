// Rozměry prvního vozu soupravy Tatra v místních metrech. Čelo je ve směru +z.
export const PILOT_TRIP = '685462';
export const CABIN_DOORS = [6.02, 0.09, -5.96];
export const CABIN_SEATS = [-4.9, -3.85, -2.8, -1.75, 1.55, 2.6, 3.65, 4.7].flatMap((z) =>
  [-0.81, 0.81].map((x) => ({ x, z })),
);

export const ARTICULATED_TRIP = '685463';
export const BUS_TRIP = '688856';
export const TROLLEY_TRIP = '692185';

export const TATRA_CABIN = [{ doors: CABIN_DOORS, seats: CABIN_SEATS, min: -6.53, max: 6.48, front: true, rear: true }];
export const ARTICULATED_CABIN = [
  { length: 9.4, doors: [2.36, -3.25], rows: [-1.9, -0.85, 0.2, 1.25], min: -4.7, max: 3.05 },
  { length: 10.34, doors: [0], rows: [-3.6, -2.5, -1.4, 1.4, 2.5, 3.6], min: -5.17, max: 5.17 },
  { length: 9.4, doors: [3.25, -2.36], rows: [-1.25, -0.2, 0.85, 1.9], min: -3.05, max: 4.7 },
].map((section) => ({ ...section, seats: section.rows.flatMap((z) => [-0.81, 0.81].map((x) => ({ x, z }))) }));

// Přepážka za řidičem autobusu a trolejbusu (E147, mhd.py): od x = 0,2 m ke straně řidiče (+x) v z = 4,2 m.
// Hráč k ní dojde na STAND_GAP (do strany a podél vozu), dál na místo řidiče ne; ulička ke dveřím vpředu
// (strana −x) zůstává volná.
export const DRIVER_PARTITION = Object.freeze({ x: 0.2, z: 4.2 });
export const STAND_GAP = Object.freeze({ x: 0.15, z: 0.25 });

export const BUS_CABIN = [
  {
    length: 12,
    doors: [4.69, -0.63, -4.23],
    wheelWells: [3.3, -2.6],
    driver: DRIVER_PARTITION,
    min: -5.1,
    max: 5.04,
    seats: [-3.07, -1.95, 0.63, 1.76, 2.94].flatMap((z) => [-0.81, 0.81].map((x) => ({ x, z }))),
  },
];

// Škoda 26Tr podle výkresu boku v produktovém listu výrobce (E140): troje dveře, krátký převis vpředu.
// Na straně dveří (x < 0) jsou sedadla jen mezi dveřmi, naproti prostředním dveřím je volná plocha
// a na druhé straně sedadlo na zadní plošině.
export const TROLLEY_CABIN = [
  {
    length: 12,
    doors: [4.88, 0.54, -4.24],
    wheelWells: [3.3, -2.59],
    driver: DRIVER_PARTITION,
    min: -5.1,
    max: 4.96,
    seats: [
      ...[-3.0, -1.9, -0.75, 1.95, 3.1].map((z) => ({ x: -0.81, z })),
      ...[-4.6, -3.0, -1.9, 1.95, 3.1].map((z) => ({ x: 0.81, z })),
    ],
  },
];

export const CABIN_SERVICES = [
  {
    trip: PILOT_TRIP,
    model: 'Tramvaj Tatra',
    destination: 'Bolevec',
    type: 'tram',
    ref: '1',
    stop: '54717/1',
    name: 'Průchozí tramvaj · linka 1',
    marker: '1 · Průchozí Tatra',
    aliases: ['Tatra'],
    access: 'První vůz spoje 685462 směr Bolevec. V pondělí 9. 11. 2026 odjezd v 10:06 ze stanoviště 1.',
  },
  {
    trip: ARTICULATED_TRIP,
    model: 'Článková tramvaj',
    destination: 'Bolevec',
    type: 'tram',
    ref: '1',
    stop: '54717/1',
    name: 'Článková tramvaj · linka 1',
    marker: '1 · Článková tramvaj',
    aliases: [],
    access: 'Tři průchozí články spoje 685463 směr Bolevec. V pondělí 9. 11. 2026 odjezd v 10:13 ze stanoviště 1.',
  },
  {
    trip: BUS_TRIP,
    model: 'Autobus SOR',
    destination: 'Hlavní nádraží',
    type: 'bus',
    ref: '33',
    stop: '54717/4',
    name: 'Průchozí autobus · linka 33',
    marker: '33 · Průchozí autobus',
    aliases: ['SOR'],
    access: 'Spoj 688856 směr Hlavní nádraží. V pondělí 9. 11. 2026 odjezd v 8:20 ze stanoviště 4.',
  },
  {
    trip: TROLLEY_TRIP,
    model: 'Trolejbus',
    destination: 'Karlov',
    type: 'trolleybus',
    ref: '49',
    stop: '53408/1',
    name: 'Průchozí trolejbus · linka 49',
    marker: '49 · Průchozí trolejbus',
    aliases: [],
    access: 'Spoj 692185 směr Karlov. V pondělí 9. 11. 2026 odjezd v 8:26 ze stanoviště 1 u hlavního nádraží.',
  },
];

export function boardingDoor(across, along, doors = CABIN_DOORS) {
  if (across < 1.22 || across > 3.9) return null;
  return doors.find((z) => Math.abs(z - along) <= 0.85) ?? null;
}

/** Může hráč ve voze stát v bodě (x, z) článku section? */
export function canStand(section, x, z) {
  const atJoint = Math.abs(z) > (section.length ?? Infinity) / 2 - 0.75;
  return (
    Math.abs(x) <= (atJoint ? 0.68 : 1.04) &&
    z >= section.min &&
    z <= section.max &&
    !(Math.abs(x) > 0.68 && section.wheelWells?.some((axle) => Math.abs(z - axle) < 0.7)) &&
    !(section.driver && x > section.driver.x - STAND_GAP.x && z > section.driver.z - STAND_GAP.z) &&
    !section.seats.some((seat) => Math.abs(x - seat.x) < 0.43 && Math.abs(z - seat.z) < 0.47)
  );
}

export class TramCabin {
  constructor(door, platform, layout = TATRA_CABIN, section = 0) {
    this.layout = layout;
    this.section = section;
    this.x = -0.82;
    this.z = door;
    this.yaw = door > 0.5 ? Math.PI : 0;
    this.pitch = 0;
    this.platform = platform;
    this.seat = null;
  }

  walk(dt, right, forward) {
    if (this.seat || (!right && !forward)) return;
    const scale = (dt * 1.75) / Math.max(1, Math.hypot(right, forward));
    const sin = Math.sin(this.yaw),
      cos = Math.cos(this.yaw);
    const x = this.x + (forward * sin - right * cos) * scale;
    let z = this.z + (forward * cos + right * sin) * scale;
    const current = this.layout[this.section];
    if (canStand(current, x, this.z)) this.x = x;
    let index = this.section;
    if (!current.rear && z < current.min && index + 1 < this.layout.length) {
      index++;
      z += (current.length + this.layout[index].length) / 2;
    } else if (!current.front && z > current.max && index > 0) {
      index--;
      z -= (current.length + this.layout[index].length) / 2;
    }
    if (canStand(this.layout[index], this.x, z)) {
      this.section = index;
      this.z = z;
    }
  }

  get door() {
    return this.x < -0.3 ? (this.layout[this.section].doors.find((z) => Math.abs(this.z - z) <= 0.6) ?? null) : null;
  }

  nearbySeat() {
    let nearest = null,
      distance = 1.06;
    for (const seat of this.layout[this.section].seats) {
      const d = Math.hypot(this.x - seat.x, this.z - seat.z);
      if (d < distance) {
        nearest = seat;
        distance = d;
      }
    }
    return nearest;
  }

  get action() {
    if (this.seat) return 'Vstát';
    if (this.door !== null) return 'Vystoupit';
    return this.nearbySeat() ? 'Sednout si' : null;
  }
}
