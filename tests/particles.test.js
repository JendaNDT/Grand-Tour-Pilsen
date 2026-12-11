import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Scene } from 'three/webgpu';
import { Particles } from '../src/fx/particles.js';

test('částice sdílejí rozpočet, pohybují se, zanikají a při vypnutí zůstanou skryté', () => {
  let limit = 4;
  const particles = new Particles(new Scene(), { backend: {} }, () => limit, 8);
  for (const kind of ['glass', 'sparks', 'smoke', 'dust']) particles.emit(kind, 5, 8, 12, 3);
  particles.update(0.1, [], {});
  assert.equal(particles.mesh.geometry.instanceCount, 4);
  assert.ok(particles.state.getY(0) > 8 && particles.state.getW(0) > 0);
  limit = 2;
  particles.update(0.1, [], {});
  assert.equal(particles.mesh.geometry.instanceCount, 2);
  particles.update(3, [], {});
  assert.equal(particles.mesh.visible, false);
  const car = { health: 19, yaw: 0, type: { len: 4, h: 1.4 }, x: 0, y: 0, z: 0 };
  particles.update(0.2, [car], car);
  assert.equal(particles.mesh.visible, true);
  particles.enabled = false;
  const cursor = particles.cursor;
  particles.update(0.2, [car], car);
  assert.equal(particles.cursor, cursor);
  assert.equal(particles.mesh.visible, false);
});

test('vrak kouří černě, pak hoří svítivými plameny a vychladlý vrak už nekouří', () => {
  const particles = new Particles(new Scene(), { backend: {} }, () => 64, 64);
  const car = { health: 0, burn: 1, yaw: 0, type: { len: 4, h: 1.4 }, x: 0, y: 0, z: 0 };
  const bright = () => {
    let peak = 0;
    for (let i = 0; i < particles.cursor; i++) peak = Math.max(peak, particles.tint.getX(i));
    return peak;
  };
  particles.update(0.2, [car], car);
  assert.ok(particles.cursor > 0 && bright() < 0.2, 'hustý tmavý kouř');
  car.burn = 20;
  particles.update(0.2, [car], car);
  assert.ok(bright() > 1.5, 'plameny září nad běžný jas');
  const alpha = particles.tint.getW(particles.cursor - 1);
  assert.ok(alpha > 0 && alpha < 1, 'černý dým je průsvitný');
  particles.emit('glass', 0, 0, 0, 1);
  assert.equal(particles.tint.getW(particles.cursor - 1), 1, 'střepy jsou plné');
  car.burn = 500;
  const cursor = particles.cursor;
  particles.update(0.2, [car], car);
  assert.equal(particles.cursor, cursor, 'vychladlý vrak nekouří');
  car.burn = 20;
  particles.setEnabled(false);
  particles.update(0.2, [car], car);
  assert.equal(particles.cursor, cursor, 'volba Částice vypne kouř i oheň');
});

test('plamen a dým nejdřív narostou a pak zmizí, jiskra se jen zmenšuje', () => {
  for (const [kind, grows] of [
    ['fire', true],
    ['smokeDark', true],
    ['sparks', false],
  ]) {
    const particles = new Particles(new Scene(), { backend: {} }, () => 64, 64);
    particles.emit(kind, 0, 0, 0, 1);
    const life = particles.shape[1];
    const radii = [0, 0.3, 0.68].map((dt) => {
      particles.update(dt * life, [], { x: 0, z: 0 });
      return particles.state.getW(0);
    });
    if (grows) assert.ok(radii[0] === 0 && radii[1] > 0, `${kind} roste z nuly`);
    else assert.ok(radii[0] > radii[1], `${kind} se zmenšuje`);
    assert.ok(radii[2] < 0.1 * particles.shape[0], `${kind} na konci skoro zmizí`);
  }
});
