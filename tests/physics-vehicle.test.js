import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, Matrix4, MeshBasicMaterial } from 'three/webgpu';
import { carChassis } from '../src/entities/car-body.js';
import { makeCarWheels } from '../src/entities/car-wheels.js';
import { driveRoute } from '../src/game/ai-driver.js';
import { loadJolt } from '../src/physics/jolt.js';
import { PhysicsWorld, layers } from '../src/physics/world.js';
import { PlayerVehicle, SUSPENSION, vehicleSpec } from '../src/physics/vehicle.js';
import { CAR_TYPES } from '../src/entities/models.js';
import { VehicleManager } from '../src/entities/vehicles.js';
import { TrafficBodies } from '../src/physics/traffic-bodies.js';
const Jolt = await loadJolt();
const asphalt = () => 1;

function track(type, angle = 0, surface = asphalt, ground = null) {
  const physics = new PhysicsWorld(Jolt);
  const addBox = (x, y, z, halfSizes, tilt = 0) => {
    const half = new Jolt.Vec3(...halfSizes),
      pos = new Jolt.RVec3(x, y, z);
    const rotation = new Jolt.Quat(Math.sin(tilt / 2), 0, 0, Math.cos(tilt / 2));
    const settings = new Jolt.BodyCreationSettings(
      new Jolt.BoxShape(half),
      pos,
      rotation,
      Jolt.EMotionType_Static,
      layers.STATIC,
    );
    physics.bodies.CreateAndAddBody(settings, Jolt.EActivation_DontActivate);
    for (const value of [half, pos, rotation, settings]) Jolt.destroy(value);
  };
  addBox(0, -1 / Math.cos(angle), 0, [2000, 1, 6000], angle);
  const car = {
    type: CAR_TYPES[type],
    x: 0,
    y: 0,
    z: 0,
    gPitch: angle,
    yaw: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    speed: 0,
    steer: 0,
    health: 100,
  };
  const vehicle = new PlayerVehicle(physics, car);
  const tick = (throttle = 0, steer = 0, brake = false, arcade = true) => {
    vehicle.drive(1 / 60, throttle, steer, brake, arcade, surface, ground);
    physics.engine.Step(1 / 60, 1);
    vehicle.read();
  };
  for (let i = 0; i < 120; i++) tick(0, 0, true);
  return {
    car,
    vehicle,
    tick,
    addBox,
    close() {
      vehicle.dispose();
      physics.dispose();
    },
  };
}

test('poháněné nápravy a rychlost na omezovači odpovídají typu auta', () => {
  for (const type of Object.values(CAR_TYPES)) {
    const s = vehicleSpec(type);
    assert.ok(vehicleSpec(type, { tires: true }).grip > s.grip);
    // Lepší brzdy zvedají brzdnou sílu o 18 % a nic jiného nemění.
    const braked = vehicleSpec(type, { brakes: true });
    assert.ok(Math.abs(braked.brake / s.brake - 1.18) < 1e-9);
    assert.equal(braked.mass, s.mass);
    const speed = (s.rpm * Math.PI * s.radius) / (30 * s.finalRatio * s.gears.at(-1));
    assert.ok(Math.abs(speed - type.maxSpeed) < 0.01);
    const expected = ['pickup', 'police', 'suv'].includes(type.id)
      ? [0, 2]
      : ['sport', 'van'].includes(type.id)
        ? [2]
        : [0];
    assert.deepEqual(s.driven, expected);
  }
});

for (const [type, from, to, minDistance, maxDistance] of [
  ['hatch', 8.5, 10, 23, 28],
  ['sport', 3.8, 4.8, 18, 23],
]) {
  test(type + ' splní zrychlení na 100 km/h i brzdnou dráhu s ABS', () => {
    const { car, tick, close } = track(type);
    try {
      let steps = 0;
      while (car.speed * 3.6 < 100 && steps < 1200) {
        tick(1);
        steps++;
      }
      assert.ok(steps / 60 >= from && steps / 60 <= to && car.speed * 3.6 >= 100, 'Zrychlení za ' + steps / 60 + ' s');
      const start = car.z;
      // Brzda až do zastavení. Přeskočení nuly už znamená začátek couvání.
      for (let i = 0; i < 600 && car.speed > 0; i++) tick(-1);
      const distance = car.z - start;
      assert.ok(car.speed <= 0);
      assert.ok(distance >= minDistance && distance <= maxDistance, 'Brzdná dráha ' + distance + ' m');
    } finally {
      close();
    }
  });
}

for (const [type, from, to] of [
  ['hatch', 11, 14],
  ['sedan', 0, 30],
  ['sport', 4, 6],
  ['van', 0, 30],
]) {
  test(type + ' v realistickém režimu zabrzdí ze 100 km/h na 36 až 45 metrech', (t) => {
    const { car, tick, close } = track(type);
    try {
      let steps = 0;
      while (car.speed * 3.6 < 100 && steps < 1800) {
        tick(1, 0, false, false);
        steps++;
      }
      assert.ok(car.speed * 3.6 >= 100 && steps / 60 >= from && steps / 60 <= to, 'Zrychlení za ' + steps / 60 + ' s');
      const start = car.z;
      for (let i = 0; i < 600 && car.speed > 0; i++) tick(-1, 0, false, false);
      const metres = car.z - start;
      t.diagnostic(`${(steps / 60).toFixed(2)} s na 100 km/h, ${metres.toFixed(2)} m brzdění.`);
      assert.ok(car.speed <= 0);
      assert.ok(metres >= 36 && metres <= 45, 'Brzdná dráha ' + metres + ' m');
    } finally {
      close();
    }
  });
}

test('malé auto při držení arkádové brzdy rychle dobrzdí z městské rychlosti', () => {
  for (const [kmh, maxDistance, maxTime] of [
    [15, 1.25, 0.5],
    [50, 8.5, 1.4],
  ]) {
    const { car, tick, close } = track('hatch');
    try {
      for (let n = 0; car.speed * 3.6 < kmh && n < 600; n++) tick(1);
      assert.ok(car.speed * 3.6 >= kmh);
      const start = car.z;
      let frames = 0;
      while (car.speed > 0.1 && frames < 180) {
        tick(-1);
        frames++;
      }
      assert.ok(car.speed <= 0.1);
      assert.ok(car.z - start < maxDistance, 'Brzdná dráha ' + (car.z - start));
      assert.ok(frames / 60 < maxTime, 'Doba brzdění ' + frames / 60);
    } finally {
      close();
    }
  }
});

test('auto nepřejede okraj světa: zůstane na hranici a rychlost ven se obrátí a zeslabí', () => {
  const bounds = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 80 };
  const drive = (limit) => {
    const { car, tick, vehicle, close } = track('hatch');
    try {
      let furthest = car.z,
        bounced = 0,
        speedAtEdge = 0;
      for (let n = 0; n < 900; n++) {
        tick(1);
        if (limit && vehicle.keepInside(bounds)) {
          bounced++;
          speedAtEdge = Math.max(speedAtEdge, Math.abs(car.vz));
        }
        furthest = Math.max(furthest, car.z);
      }
      return { furthest, bounced, speedAtEdge, vz: car.vz };
    } finally {
      close();
    }
  };
  const free = drive(false);
  assert.ok(free.furthest > 120, 'bez omezení auto okraj přejede: ' + free.furthest);
  const limited = drive(true);
  assert.ok(limited.bounced > 0, 'omezení zasáhlo');
  assert.ok(limited.furthest <= 80 + 0.5, 'nejdál ' + limited.furthest);
  assert.ok(limited.speedAtEdge < 40, 'po odrazu je rychlost slabá');
  // Vně hranic se nic nemění: stejná jízda s volnou hranicí dopadne jako bez omezení.
  const roomy = { minX: -1000, maxX: 1000, minZ: -1000, maxZ: 5000 };
  const { car, tick, vehicle, close } = track('hatch');
  try {
    for (let n = 0; n < 200; n++) {
      tick(1);
      assert.equal(vehicle.keepInside(roomy), false);
    }
    assert.ok(car.z > 0);
  } finally {
    close();
  }
});

test('arkádové řízení rychle zatočí v městské rychlosti a při dojezdu zpomalí', () => {
  for (const steer of [0, 0.65]) {
    const { car, tick, close } = track('hatch');
    try {
      for (let i = 0; car.speed * 3.6 < 40 && i < 360; i++) tick(1);
      assert.ok(car.speed * 3.6 >= 40);
      const yaw = car.yaw;
      const frames = steer ? 30 : 120;
      for (let i = 0; i < frames; i++) tick(0, steer);
      if (steer) {
        const angle = (Math.abs(car.yaw - yaw) * 180) / Math.PI;
        assert.ok(angle > 16 && angle < 24, 'Změna směru za půl sekundy: ' + angle);
      } else {
        assert.ok(car.speed * 3.6 > 28 && car.speed * 3.6 < 36, 'Rychlost po dojezdu: ' + car.speed * 3.6);
      }
    } finally {
      close();
    }
  }
});

test('po přepnutí řízení i předání auta provozu se obnoví běžný motor a brzdy', async () => {
  const { TrafficBodies } = await import('../src/physics/traffic-bodies.js');
  const { vehicle, tick, close } = track('hatch');
  const settings = () => [
    vehicle.controller.GetEngine().mMaxTorque,
    ...vehicle.wheels.map((wheel) => wheel.GetSettings().mMaxBrakeTorque),
  ];
  const traffic = new TrafficBodies(vehicle.physics);
  try {
    tick(0, 0, false, false);
    const standard = settings();
    tick(1);
    assert.ok(settings().every((value, index) => value > standard[index]));
    tick(0, 0, false, false);
    assert.deepEqual(settings(), standard);
    tick(1);
    traffic.keepCar(vehicle);
    assert.deepEqual(settings(), standard);
    assert.equal(traffic.takeCar(vehicle.car), vehicle);
  } finally {
    traffic.dispose();
    close();
  }
});

test('ruční brzda udrží vůz na patnáctiprocentním svahu', () => {
  const { car, tick, close } = track('hatch', Math.atan(0.15));
  try {
    const start = car.z;
    for (let i = 0; i < 600; i++) tick(0, 0, true);
    assert.ok(Math.abs(car.z - start) < 0.1);
  } finally {
    close();
  }
});

test('v kopci zabrzdí i bez ruční brzdy a po přidání plynu se rozjede', () => {
  for (const arcade of [false, true])
    for (const grade of [-0.15, 0.15]) {
      const { car, tick, close } = track('hatch', Math.atan(grade));
      try {
        const start = car.z;
        for (let i = 0; i < 480; i++) tick(0, 0, false, arcade);
        assert.ok(Math.abs(car.z - start) < 0.1, 'Popojetí ve svahu ' + (car.z - start) + ' m');
        assert.equal(car.brakeLights, true);
        for (let i = 0; i < 160; i++) tick(-Math.sign(grade), 0, false, arcade);
        assert.ok(car.speed * -Math.sign(grade) > 1, 'Rychlost při rozjezdu ' + car.speed);
        assert.equal(car.brakeLights, false);
      } finally {
        close();
      }
    }
});

test('arkádová pomoc ustupuje postupně při stáčení volantu proti smyku', () => {
  const { car, vehicle, close } = track('hatch');
  try {
    const rotation = (steer) => {
      car.speed = 15;
      vehicle.velocity.Set(0, 0.8, 0);
      vehicle.body.SetAngularVelocity(vehicle.velocity);
      vehicle.drive(1 / 60, 0, steer, false, true, asphalt);
      return vehicle.body.GetAngularVelocity().GetY();
    };
    const straight = rotation(0);
    const partial = rotation(0.35);
    const full = rotation(1);
    assert.ok(straight < partial && partial < full);
    assert.ok(Math.abs(full - 0.8) < 1e-6);
  } finally {
    close();
  }
});

test('při převzetí auta kola i převodovka navážou na jeho rychlost a karoserie na svůj sklon', () => {
  const { car, vehicle, close } = track('sedan');
  try {
    car.mesh = { userData: { wheels: { userData: { roll: 1.7 } } } };
    for (const [mode, speed] of [
      ['ai', 18],
      ['parked', 0],
      ['loose', -4],
    ]) {
      const pitch = -0.15;
      Object.assign(car, {
        mode,
        pitch: -0.12,
        gPitch: -0.03,
        roll: 0.08,
        gRoll: 0.06,
        yaw: 0.3,
        vx: speed * Math.cos(pitch) * Math.sin(0.3),
        vy: -speed * Math.sin(pitch),
        vz: speed * Math.cos(pitch) * Math.cos(0.3),
        speed,
        x: 2,
        y: 1.6,
        z: 5,
      });
      vehicle.teleport();
      vehicle.read();
      assert.ok(Math.abs(car.speed - speed) < 1e-5);
      assert.ok(Math.abs(car.pitch - pitch) < 1e-6 && Math.abs(car.roll - 0.14) < 1e-6);
      assert.ok(Math.hypot(car.x - 2, car.y - 1.6, car.z - 5) < 1e-6);
      for (const wheel of vehicle.wheels) {
        assert.ok(Math.abs(wheel.GetAngularVelocity() * vehicle.spec.radius - speed) < 1e-6);
        assert.ok(Math.abs(wheel.GetRotationAngle() - 1.7) < 1e-6);
      }
      if (speed !== 0) {
        assert.equal(Math.sign(car.gear), Math.sign(speed));
        assert.ok(car.rpm >= 1000 && car.rpm <= vehicle.spec.rpm);
      }
    }
  } finally {
    close();
  }
});

test('při propružení se vykreslené kolo posune mezi dvěma skutečnými polohami', () => {
  const { car, vehicle, tick, addBox, close } = track('hatch');
  try {
    car.mesh = new Group();
    const wheels = makeCarWheels(new BoxGeometry(), new MeshBasicMaterial(), carChassis(car.type), true);
    car.mesh.userData.wheels = wheels;
    const wheelMatrix = new Matrix4();
    const height = () => {
      wheels.getMatrixAt(0, wheelMatrix);
      return wheelMatrix.elements[13];
    };
    vehicle.render(1);
    const start = height();
    addBox(vehicle.spec.track / 2, -0.14, vehicle.spec.wheelbase / 2, [0.4, 0.25, 0.65]);
    tick(0, 0, true);
    vehicle.render(0);
    assert.ok(Math.abs(height() - start) < 1e-6);
    vehicle.render(0.5);
    const midway = height();
    vehicle.render(1);
    const end = height();
    assert.ok(end > start + 0.05, 'Kolo se zvedlo o ' + (end - start) + ' m.');
    assert.ok(Math.abs(midway - (start + end) / 2) < 1e-6);
    assert.ok(
      Math.abs(end - (wheels.userData.wheelR + SUSPENSION.rest - vehicle.wheels[0].GetSuspensionLength())) < 1e-6,
    );
  } finally {
    close();
  }
});

test('vykreslené kolo se točí mezi skutečnými úhly kroků, i když se jeho rychlost mění', () => {
  const { car, vehicle, tick, close } = track('hatch');
  try {
    car.mesh = new Group();
    const wheels = makeCarWheels(new BoxGeometry(), new MeshBasicMaterial(), carChassis(car.type), true);
    car.mesh.userData.wheels = wheels;
    const matrix = new Matrix4();
    const rendered = (alpha) => {
      vehicle.render(alpha);
      wheels.getMatrixAt(0, matrix);
      return Math.atan2(-matrix.elements[9], matrix.elements[5]);
    };
    const gap = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
    const wheel = vehicle.wheels[0];
    let jump = 0,
      forward = 0,
      reverse = 0;
    // Plný plyn, couvání a brzda střídají prokluz s odvalováním, takže se rychlost kola mění z kroku na krok.
    const plan = [
      [60, 1, false],
      [90, -1, false],
      [40, 0, true],
      [60, -1, false],
    ];
    for (const [count, throttle, brake] of plan)
      for (let i = 0; i < count; i++) {
        const before = wheel.GetRotationAngle(),
          rate = wheel.GetAngularVelocity();
        tick(throttle, 0, brake);
        const after = wheel.GetRotationAngle();
        jump = Math.max(jump, Math.abs(wheel.GetAngularVelocity() - rate) / 60);
        const turn = gap(after, before);
        if (Math.abs(turn) > 0.05) turn > 0 ? (forward += 1) : (reverse += 1);
        assert.ok(Math.abs(gap(rendered(0), before)) < 1e-3, 'Kolo na začátku kroku nesedí na předchozí úhel.');
        assert.ok(Math.abs(gap(rendered(1), after)) < 1e-3, 'Kolo na konci kroku nesedí na nový úhel.');
        assert.ok(Math.abs(gap(rendered(0.5), before + turn / 2)) < 1e-3, 'Kolo uprostřed kroku neleží mezi nimi.');
      }
    assert.ok(jump > 0.05, 'Zkouška musí obsahovat skok rychlosti kola, jinak by chybu nezachytila: ' + jump);
    assert.ok(forward > 20 && reverse > 20, 'Kolo se musí točit vpřed i vzad: ' + forward + ' / ' + reverse);
  } finally {
    close();
  }
});

test('při 250 km/h zůstane vůz na nájezdové straně stěny tlusté 20 cm', () => {
  const { car, vehicle, tick, addBox, close } = track('sport');
  try {
    addBox(0, 2, 5, [10, 2, 0.1]);
    car.vz = car.speed = 250 / 3.6;
    vehicle.teleport();
    for (let i = 0; i < 60; i++) {
      tick();
      assert.ok(car.z < 5);
    }
  } finally {
    close();
  }
});

test('fyzický náraz poškodí karoserii, lehký dotyk stěny ji nepoškodí', () => {
  for (const speed of [2, 15]) {
    const { car, vehicle, tick, addBox, close } = track('hatch');
    try {
      vehicle.physics.onImpact = (...args) => vehicle.recordImpact(...args);
      addBox(0, 2, 3, [3, 2, 0.1]);
      car.speed = car.vz = speed;
      vehicle.teleport();
      for (let i = 0; i < 120; i++) {
        tick();
        if (vehicle.impactSpeed) vehicle.applyImpact();
      }
      if (speed === 2) assert.equal(car.health, 100);
      // E141: zdraví ubývá o (rychlost − 3) · 3, tři takové nárazy do zdi udělají z auta vrak.
      else assert.ok(car.health < 75 && car.health > 45, 'Stav karoserie ' + car.health);
    } finally {
      close();
    }
  }
});

test('bez kola si auto sedne na náboj, drží méně a po opravě se kolo vrátí', () => {
  const { car, vehicle, tick, close } = track('hatch');
  try {
    const level = car.roll;
    const wheels = { userData: { lost: 2 } };
    car.mesh = { userData: { wheels } };
    car.damage = { wheelFL: 1 };
    vehicle.syncWheels();
    assert.ok(Math.abs(vehicle.wheels[1].GetSettings().mRadius - 0.12) < 1e-6);
    assert.ok(Math.abs(vehicle.wheels[0].GetSettings().mRadius - vehicle.spec.radius) < 1e-6);
    for (let i = 0; i < 180; i++) tick(0, 0, true);
    // levý přední roh klesne na náboj, auto se nakloní doleva
    assert.ok(car.roll - level > 0.05, 'náklon ' + car.roll);
    assert.ok(vehicle.wheels[1].HasContact(), 'náboj se opře o zem');
    // rozjede se a táhne doleva (k −x): drhnoucí náboj i řízení stočené k chybějícímu kolu
    const x0 = car.x;
    for (let i = 0; i < 300; i++) tick(0.6, 0, false);
    assert.ok(car.speed > 5, 'rychlost ' + car.speed);
    assert.ok(car.x < x0 - 0.3 && car.yaw < -0.1, 'stáčení ' + (car.x - x0));
    assert.ok(vehicle.callbacks.GetCombinedFriction(1, 0, 1) < vehicle.callbacks.GetCombinedFriction(0, 0, 1) * 0.5);
    wheels.userData.lost = 0;
    vehicle.syncWheels();
    assert.ok(Math.abs(vehicle.wheels[1].GetSettings().mRadius - vehicle.spec.radius) < 1e-6);
    for (let i = 0; i < 240; i++) tick(0, 0, true);
    assert.ok(Math.abs(car.roll - level) < 0.01, 'náklon po opravě ' + car.roll);
  } finally {
    close();
  }
});

function driveCircle(type, targetSpeed) {
  const { car, vehicle, tick, close } = track(type);
  try {
    const radius = 50;
    car.vz = car.speed = targetSpeed;
    vehicle.teleport();
    let total = 0;
    let samples = 0;
    let largestError = 0;
    const clampInput = (value) => Math.max(-1, Math.min(1, value));
    for (let i = 0; i < 24 * 60; i++) {
      const angle = Math.atan2(car.z, radius - car.x) + 8 / radius;
      const dx = radius * (1 - Math.cos(angle)) - car.x;
      const dz = radius * Math.sin(angle) - car.z;
      const direction = Math.atan2(dx, dz) - car.yaw;
      const wheelAngle = Math.atan2(2 * vehicle.spec.wheelbase * Math.sin(direction), Math.hypot(dx, dz));
      const steeringLimit = Math.min(1, 0.13 + 32 / (32 + car.speed ** 2));
      const { vx, vz } = car;
      tick(clampInput((targetSpeed - car.speed) * 0.8), clampInput(-wheelAngle / (0.62 * steeringLimit)), false, false);
      if (i < 12 * 60) continue;
      const distance = Math.hypot(car.x - radius, car.z);
      largestError = Math.max(largestError, Math.abs(distance - radius));
      total += (((vx - car.vx) * (car.x - radius) + (vz - car.vz) * car.z) * 60) / (distance * 9.81);
      samples++;
    }
    return { largestError, lateralG: total / samples };
  } finally {
    close();
  }
}

for (const type of ['hatch', 'sedan', 'sport', 'van']) {
  test(type + ' drží na suchém padesátimetrovém kruhu boční zrychlení 0,85 až 0,95 g', (t) => {
    const { largestError, lateralG } = driveCircle(type, 21);
    t.diagnostic('Boční zrychlení ' + lateralG.toFixed(3) + ' g.');
    assert.ok(largestError < 0.5, 'Odchylka od kružnice ' + largestError + ' m');
    assert.ok(lateralG >= 0.85 && lateralG <= 0.95, 'Boční zrychlení ' + lateralG + ' g');
  });
}

test('sporťák udrží stopu v rychlé zatáčce, v níž dodávka už klouže ven', (t) => {
  const sport = driveCircle('sport', 24.3);
  const van = driveCircle('van', 24.3);
  t.diagnostic(`Odchylka od kružnice ${sport.largestError.toFixed(2)} m a ${van.largestError.toFixed(2)} m.`);
  assert.ok(sport.largestError < 0.5);
  assert.ok(van.largestError > 2);
});

test('řidič dodávky s menší přilnavostí zvolí nižší rychlost v ostré zatáčce', () => {
  const car = { type: CAR_TYPES.van, yaw: 0, speed: 10, x: 0, z: 0 };
  const turn = (z) => ({ x: z * 0.7, z });
  const drive = (grip) => driveRoute(car, turn, 16, Infinity, null, 1 / 60, grip);
  assert.ok(drive(vehicleSpec(car.type).grip).targetSpeed < drive(1).targetSpeed);
  assert.equal(drive(vehicleSpec(CAR_TYPES.sport).grip).targetSpeed, drive(1).targetSpeed);
});

test('řidič přibrzdí na prudkém klesání i bez blízké stopčáry', () => {
  const car = { type: CAR_TYPES.pickup, yaw: 0, speed: 8, x: 0, z: 0, pitch: 0 };
  const point = (z) => ({ x: 0, z, tx: 0, tz: 1 });
  const drive = () => driveRoute(car, point, 8, Infinity, null, 1 / 60);
  assert.equal(drive().brake, 0);
  car.pitch = Math.atan(0.18);
  assert.ok(drive().brake > 0.1);
  car.speed = 6;
  assert.equal(drive().brake, 0);
  assert.ok(drive().throttle > 0);
});

test('dodávka na fiktivní rampě zastaví před čárou a po uvolnění pokračuje', async () => {
  const { staticMeshBody } = await import('../src/physics/colliders.js');
  const { Traffic } = await import('../src/game/traffic.js');
  const physics = new PhysicsWorld(Jolt),
    dt = 1 / 60;
  const floor = (z) => -0.3 * Math.min(12, Math.max(0, z - 12)) - 0.14 * Math.max(0, z - 24);
  const points = [];
  for (let z = -4; z < 80; z += 2) {
    const a = [-8, floor(z), z],
      b = [8, floor(z), z];
    const c = [-8, floor(z + 2), z + 2],
      d = [8, floor(z + 2), z + 2];
    points.push(...a, ...c, ...b, ...b, ...c, ...d);
  }
  staticMeshBody(physics, Float32Array.from(points));
  const car = { type: CAR_TYPES.van, x: 0, y: 0, z: 0, yaw: 0, vx: 0, vy: 0, vz: 7, speed: 7, steer: 0, health: 100 };
  const vehicle = new PlayerVehicle(physics, car);
  const signal = { kind: 'signal' },
    line = 27;
  let red = true,
    input;
  const traffic = Object.assign(Object.create(Traffic.prototype), { light: () => (red ? 'red' : 'green') });
  try {
    for (let i = 0; i < 22 * 60; i++) {
      red = i < 18 * 60;
      const gap = line - car.z - car.type.len / 2;
      let stop = Infinity;
      const limit = traffic.drivingRule(car, signal, gap - 0.45, dt, 7, [], [], (distance) => {
        stop = distance;
      });
      input = driveRoute(car, (look) => ({ x: 0, z: car.z + look, tx: 0, tz: 1 }), limit, stop, input, dt);
      vehicle.driveAI(input, dt, asphalt);
      physics.engine.Step(dt, 1);
      vehicle.read();
      if (red) assert.ok(car.z + car.type.len / 2 <= line, 'Příď přejela stopčáru.');
      if (i === 18 * 60 - 1) {
        assert.ok(gap < 1);
        assert.ok(Math.abs(car.speed) < 0.05);
      }
    }
    assert.ok(car.z > line + car.type.len);
  } finally {
    vehicle.dispose();
    physics.dispose();
  }
});

for (const route of ['rovina', 'zatáčka', 'stop čára']) {
  test('řidič AI na fyzikálním voze – ' + route, (t) => {
    const { car, vehicle, close } = track('hatch');
    const radius = 15,
      line = 46,
      dt = 1 / 60;
    const startSpeed = route === 'stop čára' ? 50 / 3.6 : 5;
    car.speed = car.vz = startSpeed;
    vehicle.teleport();
    let state,
      distance = 0,
      maxError = 0;
    try {
      for (let i = 0; i < 24 * 60; i++) {
        const angle = Math.atan2(car.z, radius - car.x);
        const sample = (look) =>
          route === 'zatáčka'
            ? { x: radius * (1 - Math.cos(angle + look / radius)), z: radius * Math.sin(angle + look / radius) }
            : { x: 0, z: car.z + look };
        const gap = route === 'stop čára' ? line - car.z - car.type.len / 2 : Infinity;
        state = driveRoute(car, sample, startSpeed, gap, state, dt);
        assert.ok(state.throttle >= 0 && state.throttle <= 1 && state.brake >= 0 && state.brake <= 1);
        assert.ok(Math.abs(state.steer) <= 1 && state.throttle * state.brake === 0);
        vehicle.controller.SetDriverInput(state.throttle, state.steer, state.brake, 0);
        vehicle.physics.engine.Step(dt, 1);
        vehicle.read();
        distance += car.speed * dt;
        if (route === 'zatáčka') maxError = Math.max(maxError, Math.abs(Math.hypot(car.x - radius, car.z) - radius));
        if (route === 'rovina') maxError = Math.max(maxError, Math.abs(car.x));
        if (route === 'stop čára') assert.ok(car.z + car.type.len / 2 <= line);
      }
      if (route === 'stop čára') {
        t.diagnostic('Příď zastavila ' + (line - car.z - car.type.len / 2).toFixed(2) + ' m před čárou.');
        assert.ok(line - car.z - car.type.len / 2 < 1, 'Vzdálenost před čárou ' + (line - car.z - car.type.len / 2));
        assert.ok(Math.abs(car.speed) < 0.05);
      } else {
        t.diagnostic('Ujetá dráha ' + distance.toFixed(1) + ' m, největší odchylka ' + maxError.toFixed(2) + ' m.');
        assert.ok(distance > 2 * Math.PI * radius);
        assert.ok(maxError < 0.5, 'Největší odchylka ' + maxError);
      }
    } finally {
      close();
    }
  });
}

test('okruh provozu drží rozpočet, rychlost a pořadí i mezi oběma hranicemi', async () => {
  const { TrafficBodies } = await import('../src/physics/traffic-bodies.js');
  const { applyQualityProfile, QUALITY } = await import('../src/config.js');
  const physics = new PhysicsWorld(Jolt);
  const traffic = new TrafficBodies(physics, QUALITY);
  const cars = Array.from({ length: 42 }, (_, n) => ({
    ...{ x: 0, y: 0, z: n * 2, yaw: 0.3, vx: 2, vy: 0.1, vz: 6, speed: 6.32, health: 100 },
    mode: 'ai',
    edge: 1,
    s: n * 2,
    type: CAR_TYPES.sedan,
  }));
  const game = {
    focus: { x: 0, z: 0 },
    world: { chunkIndex: () => 1 },
    colliders: { tiles: new Set([1]) },
    vehicles: { cars },
  };
  try {
    for (const [preset, limit] of [
      ['ultra', 40],
      ['high', 40],
      ['medium', 20],
      ['low', 10],
    ]) {
      applyQualityProfile(preset);
      traffic.selectCars(game);
      assert.equal(traffic.dynamic.size, limit);
    }
    const car = cars[0],
      vehicle = car.physical;
    vehicle.read();
    assert.ok(Math.abs(car.yaw - 0.3) < 0.0001 && Math.abs(car.vz - 6) < 0.001 && Math.abs(car.vx - 2) < 0.001);
    for (const x of [150, 219, 220]) {
      game.focus.x = x;
      traffic.selectCars(game);
      assert.equal(car.physical, vehicle);
    }
    game.focus.x = 221;
    traffic.selectCars(game);
    assert.equal(traffic.dynamic.size, 0);
    assert.equal(car.s, 0);
    assert.ok(Math.abs(car.x) < 0.001 && Math.abs(car.z) < 0.001 && Math.abs(car.vy - 0.1) < 0.001);
  } finally {
    for (const car of cars) traffic.removeCar(car);
    applyQualityProfile('high');
    physics.dispose();
  }
});

test('zaparkované auto na příčném svahu zachová výšku a sklon při přechodu přes 150 a 220 metrů', () => {
  const physics = new PhysicsWorld(Jolt);
  const traffic = new TrafficBodies(physics);
  const car = {
    type: CAR_TYPES.hatch,
    mode: 'parked',
    physicsTeleport: true,
    speed: 0,
    yaw: 0,
    x: 0,
    y: 1,
    z: 0,
    pitch: 0,
    roll: 0,
    vx: 0,
    vy: 0,
    vz: 0,
  };
  const game = {
    focus: { x: 149, z: 0 },
    vehicles: { cars: [car] },
    colliders: { tiles: new Set([0]) },
    world: { chunkIndex: () => 0, groundY: (x, z) => 2 + x * 0.12 + z * 0.15 },
  };
  try {
    traffic.selectCars(game);
    const first = car.physical;
    assert.ok(first);
    assert.equal(first.body.IsActive(), false);
    for (const [x, physical] of [
      [220, true],
      [221, false],
      [151, false],
      [149, true],
    ]) {
      game.focus.x = x;
      traffic.selectCars(game);
      assert.equal(!!car.physical, physical);
      car.physical?.read();
      assert.ok(Math.hypot(car.x, car.y - 2, car.z) < 1e-6);
      assert.ok(Math.abs((car.pitch || car.gPitch) + Math.atan(0.15)) < 1e-6);
      assert.ok(Math.abs((car.roll || car.gRoll) - Math.atan(0.12)) < 1e-6);
    }
  } finally {
    traffic.removeCar(car);
    traffic.dispose();
    physics.dispose();
  }
});

test('řidič se nepokusí rozjet auto, které po nehodě leží na střeše', () => {
  const { car, vehicle, tick, close } = track('hatch');
  try {
    car.physical = vehicle;
    car.y = 1.5;
    car.gRoll = Math.PI;
    vehicle.teleport();
    for (let i = 0; i < 180; i++) tick();
    assert.ok(Math.cos(car.roll) * Math.cos(car.pitch) < 0);
    assert.ok(vehicle.wheels.every((wheel) => !wheel.HasContact()));
    assert.equal(VehicleManager.prototype._resumeAI.call({}, car), false);

    const other = { mode: 'ai', air: true, pitch: 0, roll: 0, vx: 0, vy: 0, vz: 0 };
    car.mode = 'ai';
    const traffic = {
      dynamic: new Map([
        [car, vehicle],
        [other, { read() {} }],
      ]),
    };
    TrafficBodies.prototype.read.call(traffic, { vehicles: VehicleManager.prototype });
    assert.equal(other.mode, 'ai');
    assert.equal(car.mode, 'loose');
    assert.equal(car.wasAI, 'ai');
    assert.equal(car.crashed, true);
  } finally {
    close();
  }
});

test('odklizení nabouraného auta vyžaduje celou minutu stání a celý vůz mimo záběr', async () => {
  const { PerspectiveCamera, Scene } = await import('three/webgpu');
  const camera = new PerspectiveCamera(60, 1, 0.1, 250);
  camera.position.set(0, 1, 0);
  camera.lookAt(0, 1, -20);
  const game = { camera, player: {}, garage: {} };
  const manager = new VehicleManager(new Scene(), {}, game);
  const wreck = {
    mode: 'parked',
    crashed: true,
    x: 0,
    y: 0,
    z: 20,
    vx: 0,
    vy: 0,
    vz: 0,
    type: CAR_TYPES.sedan,
    halfLen: CAR_TYPES.sedan.len / 2,
  };
  assert.equal(manager.clearWreck(wreck, 59.9), false);
  wreck.vx = 1;
  assert.equal(manager.clearWreck(wreck, 0.1), false);
  wreck.vx = 0;
  assert.equal(manager.clearWreck(wreck, 59), false);
  wreck.z = -20;
  assert.equal(manager.clearWreck(wreck, 1), false);
  wreck.x = 12; // Střed je za pravým okrajem, část karoserie je stále v záběru.
  assert.equal(manager.clearWreck(wreck, 10), false);
  wreck.z = 20;
  game.player.lastCar = wreck;
  assert.equal(manager.clearWreck(wreck, 1), false);
  game.player.lastCar = null;
  game.garage.active = wreck;
  assert.equal(manager.clearWreck(wreck, 1), false);
  game.garage.active = null;
  game.car = wreck;
  assert.equal(manager.clearWreck(wreck, 1), false);
  game.car = null;
  assert.equal(manager.clearWreck(wreck, 1), true);
  wreck.crashed = false;
  assert.equal(manager.clearWreck(wreck, 100), false);
});

test('u stojícího vraku se při uspání a odjezdu vynuluje rychlost, pohybující se vrak dál dojíždí', async () => {
  const { TrafficBodies } = await import('../src/physics/traffic-bodies.js');
  for (const moving of [false, true]) {
    const { vehicle, car } = track('sedan', Math.atan(0.13));
    const physics = vehicle.physics,
      traffic = new TrafficBodies(physics);
    Object.assign(car, { mode: 'parked', crashed: true, vx: 0, vy: 0, vz: 0.318, speed: 0.318 });
    traffic.keepCar(vehicle);
    try {
      const id = vehicle.body.GetID();
      if (moving) {
        physics.bodies.ActivateBody(id);
        vehicle.velocity.Set(0, 0, 0.318);
        physics.bodies.SetLinearVelocity(id, vehicle.velocity);
      } else {
        physics.bodies.DeactivateBody(id);
        traffic.read({});
        assert.deepEqual([car.speed, car.vx, car.vy, car.vz], [0, 0, 0, 0]);
      }
      traffic.selectCars({
        focus: { x: 310, z: 310 },
        vehicles: { cars: [car] },
        world: { chunkIndex: () => 0 },
        colliders: { tiles: new Set([0]) },
      });
      assert.equal(car.physical, null);
      assert.equal(car.mode, moving ? 'loose' : 'parked');
      assert.ok(moving ? car.vz > 0.3 : car.speed === 0);
    } finally {
      if (car.physical) traffic.removeCar(car);
      traffic.dispose();
      physics.dispose();
    }
  }
});

test('na stejné smyšlené rovině vůz při dešti a sněhu potřebuje delší brzdnou dráhu', async () => {
  const { Weather } = await import('../src/world/weather.js');
  const distances = [];
  for (const kind of ['clear', 'rain', 'snow']) {
    const weather = new Weather(kind);
    weather.update(Date.UTC(2026, 0, 15) / 1000);
    const { car, vehicle, tick, close } = track('hatch', 0, (x, z) => weather.surfaceGrip(x, z));
    try {
      car.vz = car.speed = 16;
      vehicle.teleport();
      const start = car.z;
      for (let i = 0; i < 900 && car.speed > 0.7; i++) tick(-1);
      assert.ok(car.speed <= 0.7);
      distances.push(car.z - start);
    } finally {
      close();
    }
  }
  assert.ok(
    distances[1] > distances[0] * 1.05 && distances[2] > distances[1] * 1.1,
    'Brzdné dráhy pro sucho, déšť a sníh: ' + distances.map((n) => n.toFixed(2)).join(', '),
  );
});

test('záznam fronty označí vůz omezující rychlost a zapomene překážku po uvolnění pruhu', () => {
  const car = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, halfLen: 2, type: { wid: 1.8 } };
  const near = { x: 0, y: 0, z: 5, yaw: 0, halfLen: 2, radius: 1 };
  const far = { ...near, z: 12 };
  const path = (z) => ({ x: 0, z });
  const manager = { cars: [car, far, near], obstacles: [], drivingPath: Array.from({ length: 7 }, () => ({})) };
  let blocker;
  manager.onObstacle = (who, other) => {
    assert.equal(who, car);
    blocker = other;
  };
  const limit = (ignore) => VehicleManager.prototype._obstacleLimit.call(manager, car, 12, ignore, path);
  assert.equal(limit(null), 0);
  assert.equal(blocker, near);
  assert.ok(limit(near) > 0.4);
  assert.equal(blocker, null);
});

test('zatížení motoru pro zvuk odpovídá pohonu při rozjezdu, brzdění a couvání', () => {
  const { car, tick, close } = track('hatch');
  try {
    for (let i = 0; i < 100; i++) tick(1);
    assert.ok(car.speed > 2 && car.engineLoad > 0);
    tick(-1);
    assert.equal(car.engineLoad, 0);
    for (let i = 0; i < 180; i++) tick(-1);
    assert.ok(car.speed < -1 && car.engineLoad > 0);
    tick(1);
    assert.equal(car.engineLoad, 0);
  } finally {
    close();
  }
});

test('deset řidičů postupně opustí frontu a při zabrzdění čela zachovají odstup', async () => {
  const { driveRoute } = await import('../src/game/ai-driver.js');
  for (const brakeAgain of [false, true]) {
    const { car: first, vehicle: leader, close } = track('hatch');
    const physics = leader.physics,
      fleet = [];
    const manager = { cars: [], obstacles: [], drivingPath: Array.from({ length: 6 }, () => ({})) };
    try {
      for (let i = 0; i < 10; i++) {
        const type = CAR_TYPES[['hatch', 'sedan', 'van'][i % 3]];
        const car = i === 0 ? first : { ...first, type };
        const previous = manager.cars.at(-1);
        car.mode = 'ai';
        car.radius = type.wid * 0.56;
        car.halfLen = type.len / 2;
        car.z = previous ? previous.z - previous.halfLen - 2.4 - car.halfLen : -car.halfLen - 0.6;
        const vehicle = i === 0 ? leader : new PlayerVehicle(physics, car);
        vehicle.teleport();
        fleet.push({ vehicle, car });
        manager.cars.push(car);
      }
      const dt = 1 / 60,
        brake = { throttle: 0, brake: 1, steer: 0 };
      let lastPassed = Infinity,
        minGap = Infinity;
      for (let tick = -120; tick < 1800; tick++) {
        for (const entry of fleet) {
          const { car, vehicle } = entry;
          if (tick < 0 || (brakeAgain && vehicle === leader && tick >= 340)) {
            vehicle.driveAI(brake, dt, asphalt);
            continue;
          }
          const pointAt = (look) => ({ x: 0, z: car.z + look, tx: 0, tz: 1 });
          const limit = VehicleManager.prototype._obstacleLimit.call(manager, car, 13.89, null, pointAt);
          entry.input = driveRoute(car, pointAt, limit, Infinity, entry.input, dt);
          vehicle.driveAI(entry.input, dt, asphalt);
        }
        physics.engine.Step(dt, 1);
        for (const [i, { car, vehicle }] of fleet.entries()) {
          vehicle.read();
          if (i > 0 && tick >= 0) {
            const previous = manager.cars[i - 1];
            minGap = Math.min(minGap, previous.z - previous.halfLen - car.z - car.halfLen);
          }
        }
        const last = manager.cars.at(-1);
        if (last.z + last.halfLen >= 0) lastPassed = Math.min(lastPassed, (tick + 1) * dt);
      }
      assert.ok(minGap > 2, 'Nejmenší odstup mezi nárazníky: ' + minGap);
      if (!brakeAgain) assert.ok(lastPassed < 15.8, 'Čas posledního průjezdu: ' + lastPassed);
      else assert.ok(manager.cars.every((car) => Math.abs(car.speed) < 0.15));
    } finally {
      for (const { vehicle } of fleet.slice(1)) vehicle.dispose();
      close();
    }
  }
});

test('řidič hlídá blízkou překážku a dá přednost i autobusu za hranicí třiceti metrů', () => {
  const car = { x: 20, y: 0, z: -5, yaw: 0, speed: 4, halfLen: 2, type: { wid: 2 }, mode: 'ai' };
  const bus = { x: 20, y: 0, z: 30, halfLen: 5, departureLane: { x: 20, z: 30, tx: 0, tz: 1 } };
  const manager = { cars: [car], obstacles: [bus] };
  const limit = () => VehicleManager.prototype._obstacleLimit.call(manager, car, 18, null);
  assert.equal(limit(), Math.sqrt(5 * (35 - 5 - 2 - 2)));
  delete bus.departureLane;
  assert.equal(limit(), 18);
  manager.obstacles = [{ x: 20, y: 0, z: 5, radius: 1, halfLen: 1 }];
  assert.ok(limit() < 6);
  manager.obstacles[0].x += 31;
  assert.equal(limit(), 18);
});

test('ukončení provozu uvolní jeho těla a pomocné objekty právě jednou a předané auto dál jezdí', (t) => {
  const { car, vehicle, tick, close } = track('hatch');
  const physics = vehicle.physics;
  const traffic = new TrafficBodies(physics);
  const otherCar = { ...car, x: 8 };
  traffic.keepCar(vehicle);
  assert.equal(traffic.takeCar(car), vehicle);
  traffic.keepCar(new PlayerVehicle(physics, otherCar));
  traffic.move(car, {}, 5, 0, 0, 0, 2, 1.5, 4, 1 / 60, layers.VEHICLE);
  traffic.move(car, {}, 7, 0, 0, 0, 0.7, 1.8, 0.7, 1 / 60, layers.CHARACTER);
  const count = physics.system.GetNumBodies();
  const destroy = t.mock.method(Jolt, 'destroy');
  try {
    traffic.dispose();
    traffic.dispose();
    assert.equal(physics.system.GetNumBodies(), count - 3);
    assert.deepEqual([traffic.owners.size, traffic.active.size, traffic.dynamic.size], [0, 0, 0]);
    assert.equal(otherCar.physical, null);
    assert.equal(physics.onVehicleContact, null);
    for (const resource of [traffic.pos, traffic.rotation]) {
      assert.equal(destroy.mock.calls.filter((call) => call.arguments[0] === resource).length, 1);
    }
    for (let i = 0; i < 60; i++) tick(1);
    assert.ok(car.speed > 0.5);
  } finally {
    close();
  }
});

test('ukončení světa uklidí zbývající provoz před zničením fyziky', (t) => {
  const physics = new PhysicsWorld(Jolt);
  const traffic = new TrafficBodies(physics);
  traffic.move({ x: 0, z: 0 }, {}, 0, 0, 0, 0, 2, 1.5, 4, 1 / 60, layers.VEHICLE);
  const destroy = t.mock.method(Jolt, 'destroy');
  physics.dispose();
  const order = destroy.mock.calls.map((call) => call.arguments[0]);
  for (const resource of [traffic.pos, traffic.rotation]) {
    assert.ok(order.includes(resource) && order.indexOf(resource) < order.indexOf(physics.engine));
  }
  assert.equal(traffic.owners.size, 0);
});

test('čtení kol v kroku fyziky nevytváří pomocná pole a drží původní hodnoty smyku a vzduchu', () => {
  const { car, vehicle, tick, close } = track('hatch');
  const wheels = vehicle.wheels;
  const watched = ['filter', 'map', 'reduce', 'every'];
  const calls = {};
  for (const name of watched) {
    calls[name] = 0;
    wheels[name] = (...args) => {
      calls[name]++;
      return Array.prototype[name].apply(wheels, args);
    };
  }
  let skidding = 0;
  try {
    for (let i = 0; i < 300; i++) {
      tick(1, i < 120 ? 0 : 1, i > 240);
      // Kopie pole se do sledování nepočítá. Porovnáváme s původním zápisem výpočtu.
      const list = [...wheels];
      const touching = Array.prototype.filter.call(list, (wheel) => wheel.HasContact());
      const lateral = Array.prototype.map.call(list, (w) => (w.HasContact() ? Math.abs(w.mLateralSlip) : 0));
      // Od E148 píská i zablokované nebo protáčející se kolo (tireSlide), nejen kolo v bočním smyku.
      const skid = Math.min(1, Math.max(...lateral, car.tireSlide * 0.8));
      assert.equal(car.skid, skid, 'smyk v kroku ' + i);
      assert.equal(car.air, touching.length === 0, 'vzduch v kroku ' + i);
      assert.equal(vehicle.contactCount(), touching.length, 'dotyky v kroku ' + i);
      if (skid > 0.05) skidding++;
    }
    assert.ok(skidding > 20, 'zkouška musí zahrnout smyk, naměřeno ' + skidding);
    for (const name of watched) assert.equal(calls[name], 0, name);
  } finally {
    close();
  }
});

const wrapAngle = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

function reach(drive, kmh, arcade) {
  for (let i = 0; i < 2400 && drive.car.speed * 3.6 < kmh; i++) drive.tick(1, 0, false, arcade);
  assert.ok(drive.car.speed * 3.6 >= kmh);
}

test('karoserie se v zatáčce viditelně nakloní ven, sporťák méně než běžné auto', (t) => {
  const lean = (type) => {
    const drive = track(type);
    try {
      reach(drive, 70, false);
      let roll = 0;
      for (let i = 0; i < 180; i++) {
        drive.tick(0.3, 1, false, false);
        roll = Math.max(roll, Math.abs(drive.car.roll));
      }
      return (roll * 180) / Math.PI;
    } finally {
      drive.close();
    }
  };
  const hatch = lean('hatch'),
    sport = lean('sport'),
    van = lean('van');
  t.diagnostic(`Náklon hatch ${hatch.toFixed(1)}°, sporťák ${sport.toFixed(1)}°, dodávka ${van.toFixed(1)}°.`);
  for (const roll of [hatch, van]) assert.ok(roll > 1.8 && roll < 5, 'náklon ' + roll);
  assert.ok(sport < hatch * 0.85);
});

for (const arcade of [true, false]) {
  test((arcade ? 'arkáda' : 'realistický režim') + ': ruční brzda v zatáčce uvede auto do smyku', (t) => {
    const drive = track('hatch');
    try {
      const { car, tick } = drive;
      reach(drive, 60, arcade);
      for (let i = 0; i < 20; i++) tick(0, 1, false, arcade);
      let slide = 0,
        skid = 0;
      for (let i = 0; i < 45; i++) {
        tick(0, 1, true, arcade);
        slide = Math.max(slide, Math.abs(wrapAngle(Math.atan2(car.vx, car.vz) - car.yaw)));
        skid = Math.max(skid, car.tireSlide);
      }
      t.diagnostic(`Úhel smyku ${((slide * 180) / Math.PI).toFixed(0)}°.`);
      assert.ok(slide > (arcade ? 0.25 : 0.6), 'úhel smyku ' + slide);
      assert.ok(skid > 0.5, 'pneumatiky kouří ' + skid);
      if (!arcade) return;
      // po puštění brzdy arkáda auto sama srovná a jede dál
      for (let i = 0; i < 90; i++) tick(0.6, 0, false, true);
      const rest = Math.abs(wrapAngle(Math.atan2(car.vx, car.vz) - car.yaw));
      assert.ok(rest < 0.1 && car.speed > 4 && car.tireSlide === 0, 'srovnání ' + rest);
    } finally {
      drive.close();
    }
  });
}

test('s ABS se kola při plném brzdění točí a auto dál zatáčí', () => {
  for (const type of ['hatch', 'suv', 'van', 'sport']) {
    const drive = track(type);
    try {
      const { car, vehicle, tick } = drive;
      reach(drive, 80, false);
      const yaw = car.yaw;
      let locked = 0;
      for (let i = 0; i < 60; i++) {
        tick(-1, 0.4, false, false);
        if (i > 5) for (const wheel of vehicle.wheels) if (Math.abs(wheel.mLongitudinalSlip) > 0.5) locked++;
      }
      assert.ok(Math.abs(car.yaw - yaw) > 0.15, type + ' zatočení ' + (car.yaw - yaw));
      assert.ok(locked < 12, type + ' zablokovaná kola ' + locked);
    } finally {
      drive.close();
    }
  }
});

test('tráva auto bez plynu brzdí a houpe, asfalt ne', () => {
  const coast = (ground) => {
    const drive = track(
      'hatch',
      0,
      () => (ground === 'trava' ? 0.5 : 1),
      () => ground,
    );
    try {
      const { car, tick } = drive;
      reach(drive, 50, false);
      let shake = 0;
      for (let i = 0; i < 300; i++) {
        tick(0, 0, false, false);
        shake = Math.max(shake, Math.abs(car.roll));
      }
      return { kmh: car.speed * 3.6, shake: (shake * 180) / Math.PI };
    } finally {
      drive.close();
    }
  };
  const road = coast('asfalt'),
    grass = coast('trava');
  assert.ok(road.kmh > 40 && road.kmh < 48, 'asfalt ' + road.kmh);
  assert.ok(grass.kmh < road.kmh - 6, 'tráva ' + grass.kmh);
  assert.ok(road.shake < 0.05 && grass.shake > 0.2 && grass.shake < 3, 'houpání ' + grass.shake);
});

test('kola jedné strany na kluzkém povrchu stáčejí brzdící auto k druhé straně', () => {
  let axis = Infinity;
  const drive = track('hatch', 0, (x) => (x > axis ? 0.35 : 1));
  try {
    const { car, tick } = drive;
    reach(drive, 60, false);
    axis = car.x;
    const yaw = car.yaw;
    for (let i = 0; i < 60; i++) tick(-1, 0, false, false);
    // levá kola (x > 0) kloužou, pravá brzdí naplno
    assert.ok(car.yaw < yaw - 0.02, 'stočení ' + (car.yaw - yaw));
  } finally {
    drive.close();
  }
});

test('auto po hráči přejde na model provozu a povrch ho dál nehoupe', () => {
  const drive = track(
    'hatch',
    0,
    () => 0.5,
    () => 'trava',
  );
  try {
    const { vehicle, tick } = drive;
    for (let i = 0; i < 60; i++) tick(1, 0, false, true);
    assert.ok(vehicle.combinedGrip > 0 && vehicle.wheelGround.every((ground) => ground.bump > 0));
    vehicle.driveAI({ throttle: 0, steer: 0, brake: 1 }, 1 / 60, asphalt);
    assert.equal(vehicle.combinedGrip, 0);
    assert.ok(vehicle.wheelBump.every((bump) => bump === 0));
    assert.equal(vehicle.controller.GetTransmission().mClutchStrength, 12);
  } finally {
    drive.close();
  }
});
