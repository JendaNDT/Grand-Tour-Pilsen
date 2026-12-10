import { expect, test } from '@playwright/test';
import { action, approach, boot } from './transit-steps.js';
import { testTimeout } from './test-timeout.js';

// Vozy MHD z Blenderu (E139): každý typ zvenku i uvnitř, přepnutí podrobnosti a návrat k vozům z kódu.
const SERVICES = [
  {
    trip: '685463',
    station: 'Náměstí Republiky',
    names: ['tram-predni', 'tram-stredni', 'tram-zadni'],
    title: 'clankova',
  },
  { trip: '685462', station: 'Náměstí Republiky', names: ['tatra', 'tatra'], title: 'tatra' },
  { trip: '688856', station: 'Náměstí Republiky', names: ['bus'], title: 'autobus' },
  { trip: '692185', station: 'Hlavní nádraží', names: ['trolejbus'], title: 'trolejbus' },
];

const state = (page, trip) =>
  page.evaluate((trip) => {
    const v = __game.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
    return v.meshes.map((mesh) => {
      const model = mesh.userData.transitModel;
      return model ? { name: model.name, level: model.level, interior: model.interior } : null;
    });
  }, trip);

// Snímek z místa a směru v místních souřadnicích prvního článku vozu (x do strany, z dopředu).
async function look(page, info, name, trip, from, to) {
  await page.evaluate(
    ({ trip, from, to }) => {
      const v = __game.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip);
      const mesh = v.meshes[0];
      mesh.updateMatrixWorld(true);
      const a = mesh.localToWorld(mesh.position.clone().set(...from));
      const b = mesh.localToWorld(mesh.position.clone().set(...to));
      __view(a.x, a.y, a.z, b.x, b.y, b.z);
    },
    { trip, from, to },
  );
  const path = info.outputPath(name + '.jpg');
  await page.screenshot({ path, type: 'jpeg', quality: 85, style: '#toast, #hud { visibility: hidden }' });
  await info.attach(name, { path, contentType: 'image/jpeg' });
}

test('E139 – vozy MHD z Blenderu zvenku, uvnitř a z dálky', async ({ page }, info) => {
  test.setTimeout(testTimeout(300_000));
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await boot(page, 'quality=high&adapt=0&date=2026-11-09&hour=10&seed=1729');
  for (const service of SERVICES) {
    expect((await approach(page, service.trip, service.station)).boardable, service.title).toBe(true);
    const outside = service.names.map((name) => ({ name, level: 'plna', interior: false }));
    expect(await state(page, service.trip)).toEqual(outside);
    await look(page, info, service.title + '-celo', service.trip, [3, 2.2, 14], [0, 1.6, 2]);
    await look(page, info, service.title + '-bok', service.trip, [6.5, 1.8, -3], [0, 1.6, -3]);
    await action(page);
    expect(await page.evaluate(() => __game.ride?.event.trip.id)).toBe(service.trip);
    // Při svezení je plný interiér; cedule, dveře a směrovky zůstaly na článku.
    expect(await state(page, service.trip)).toEqual(outside.map((entry) => ({ ...entry, interior: true })));
    const inside = await page.evaluate(() => {
      const g = __game,
        mesh = g.ride.meshes[0];
      return {
        sign: Boolean(mesh.userData.sign) && mesh.children.some((child) => child.material?.map),
        doors: mesh.userData.doors.mesh.count > 0,
        windows: mesh.children.some((child) => child.material?.transparent),
      };
    });
    expect(inside).toEqual({ sign: true, doors: true, windows: true });
    await page.evaluate(() => __step(1 / 60, 2));
    const path = info.outputPath(service.title + '-uvnitr.jpg');
    await page.screenshot({ path, type: 'jpeg', quality: 85, style: '#toast { visibility: hidden }' });
    await info.attach(service.title + '-uvnitr', { path, contentType: 'image/jpeg' });
    await page.evaluate(() => __game._alight(true));
    expect(await state(page, service.trip)).toEqual(outside);
    // Pohled z dálky (vrtulník): vůz daleko od kamery přejde na lehký model a zblízka zpátky na plný.
    const levels = await page.evaluate((trip) => {
      const g = __game,
        v = g.transit.vehicles.find((vehicle) => vehicle.event.trip.id === trip),
        read = () => v.meshes.map((mesh) => mesh.userData.transitModel.level);
      const camera = { x: g.camInfo.x, z: g.camInfo.z };
      Object.assign(g.camInfo, { x: v.x + 140, z: v.z });
      g.transit.update(0, g.focus, g.vehicles.cars, true);
      const far = read();
      Object.assign(g.camInfo, { x: v.x + 5, z: v.z });
      g.transit.update(0, g.focus, g.vehicles.cars, true);
      const near = read();
      Object.assign(g.camInfo, camera);
      return { far, near };
    }, service.trip);
    expect(levels).toEqual({
      far: service.names.map(() => 'lehka'),
      near: service.names.map(() => 'plna'),
    });
    await look(page, info, service.title + '-shora', service.trip, [4, 42, 6], [0, 0, -4]);
  }
  expect(errors).toEqual([]);
});

test('E139 – nízká předvolba kreslí venku lehký model, uvnitř plný', async ({ page }) => {
  test.setTimeout(testTimeout(120_000));
  await boot(page, 'quality=low&adapt=0&date=2026-11-09&hour=10&seed=1729');
  expect((await approach(page, '685462', 'Náměstí Republiky')).boardable).toBe(true);
  expect(await state(page, '685462')).toEqual([
    { name: 'tatra', level: 'lehka', interior: false },
    { name: 'tatra', level: 'lehka', interior: false },
  ]);
  await action(page);
  expect((await state(page, '685462'))[0]).toEqual({ name: 'tatra', level: 'plna', interior: true });
});

test('E139 – ?mhd=puvodni nechá vozy z kódu', async ({ page }) => {
  test.setTimeout(testTimeout(120_000));
  await boot(page, 'mhd=puvodni&quality=low&adapt=0&date=2026-11-09&hour=10&seed=1729');
  expect((await approach(page, '685462', 'Náměstí Republiky')).boardable).toBe(true);
  expect(await state(page, '685462')).toEqual([null, null]);
});
