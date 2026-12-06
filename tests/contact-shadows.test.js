import test from 'node:test';
import assert from 'node:assert/strict';
import { PerspectiveCamera, Vector3, WebGPUCoordinateSystem } from 'three/webgpu';
import { ContactShadows, contactShadowsAllowed, contactShadowStrength } from '../src/world/contact-shadows.js';

test('parametry kontakty=0 a efekty=0 vypnou kontaktní stíny', () => {
  assert.equal(contactShadowsAllowed(new URLSearchParams('')), true);
  assert.equal(contactShadowsAllowed(new URLSearchParams('kontakty=0')), false);
  assert.equal(contactShadowsAllowed(new URLSearchParams('efekty=0')), false);
});

test('kontaktní stíny mizí v noci a pod obzorem, ve dne sílí a zataženo je změkčí', () => {
  assert.equal(contactShadowStrength(-0.05, 0, 0.2), 0);
  assert.equal(contactShadowStrength(0.4, 1, 0.2), 0);
  const sunny = contactShadowStrength(0.45, 0, 0.15);
  const cloudy = contactShadowStrength(0.45, 0, 0.95);
  assert.ok(sunny > 0.4 && sunny <= 0.5, 'za slunného dne mají přirozenou sílu');
  assert.ok(cloudy > 0.2 && cloudy < sunny, 'při zatažené obloze jsou měkčí než za slunce');
});

test('kroky ke slunci odpovídají perspektivní projekci i s posunutým výřezem kamery', () => {
  const camera = new PerspectiveCamera(65, 16 / 9, 0.1, 1500);
  camera.coordinateSystem = WebGPUCoordinateSystem;
  camera.setViewOffset(1920, 1080, 137, 85, 1280, 720);
  camera.position.set(12, 4, -7);
  camera.lookAt(0, 1, 0);
  camera.updateMatrixWorld();
  const sunDir = new Vector3(-2, 3, 1).normalize();
  const shadows = new ContactShadows(null, camera, { sunDir });
  shadows.update();
  assert.ok(shadows.strength.value > 0);
  const { x, y } = shadows.depthCoefficients.value;
  for (const distance of [0.5, 4, 24, 50]) {
    const origin = new Vector3(0.1, -0.02, -distance).applyMatrix4(camera.matrixWorld);
    const start = origin.clone().project(camera);
    const w = 1 / (start.z * x + y);
    assert.ok(Math.abs(w - distance) < 1e-8);
    const ray = new Vector3((1 + start.x) / 2, (1 - start.y) / 2, 1).multiplyScalar(w);
    for (let i = 1; i <= 8; i++) {
      ray.addScaledVector(shadows.screenDirection.value, 0.05);
      const point = origin
        .clone()
        .addScaledVector(sunDir, i * 0.05)
        .project(camera);
      assert.ok(Math.abs(ray.x / ray.z - (1 + point.x) / 2) < 1e-8);
      assert.ok(Math.abs(ray.y / ray.z - (1 - point.y) / 2) < 1e-8);
      assert.ok(Math.abs(ray.z - 1 / (point.z * x + y)) < 1e-8);
    }
  }
});
