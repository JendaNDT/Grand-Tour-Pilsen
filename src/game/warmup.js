import * as THREE from 'three/webgpu';
import { QUALITY } from '../config.js';
import { characterWarmupMeshes } from '../entities/models.js';

export async function warmup(game, renderer, canvas, loadText, bar, hasFailed) {
  const view = QUALITY.view;
  loadText.textContent = `Připravuji okolí do ${view.toLocaleString('cs-CZ')} m…`;
  await game.chunks.prepareStart(game.focus, view, (fraction) => {
    bar.style.width = `${80 + Math.round(fraction * 15)}%`;
  });
  if (hasFailed()) return;
  game._updateCamera(0.016);
  const initialCamera = !game.hasSave && {
    position: game.camera.position.clone(),
    rotation: game.camera.quaternion.clone(),
  };
  game.env.update(game.camera);
  // Materiály realistických postav (E144) se připraví spolu se světem: dočasné postavy před kamerou.
  const characters = addCharacterWarmup(game);
  // Materiál vybavení pracovních míst a štít tabule A15 (E146), ať první místo na dohled neztratí snímek.
  const roadworks = game.roadworksView?.warmupMeshes(game.camera) ?? [];
  loadText.textContent = 'Připravuji vykreslování…';
  await game.env.prepareSkyLight();
  if (game.postfx) await game.postfx.prepare();
  else await renderer.compileAsync(game.scene, game.camera);
  if (hasFailed()) return;
  canvas.style.visibility = 'hidden';
  const facing = game.camera.quaternion.clone();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < 8; i++) {
    game.camera.quaternion.copy(facing);
    game.camera.rotateOnWorldAxis(up, (i * Math.PI) / 4);
    game.env.update(game.camera);
    game.render();
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (hasFailed()) return;
  }
  await renderer.backend.device?.queue.onSubmittedWorkDone();
  removeCharacterWarmup(characters);
  game.roadworksView?.removeWarmup(roadworks);
  if (hasFailed()) return;
  game.camera.quaternion.copy(facing);
  if (initialCamera) {
    game.camera.position.set(-32, 7, 108);
    game.camera.lookAt(1, 25, 4);
  }
  game.postfx?.resetHistory();
  game.env.update(game.camera);
  bar.style.width = '100%';
  game.render();
  return initialCamera;
}

/**
 * Dočasné postavy pro zahřátí pipeline realistických postav (E144): hrdina s materiály L0 a L1 před
 * kamerou. Volá se při startu a po změně předvolby (rebuildGraphics), kdy se mění stíny a prostředí.
 */
export function addCharacterWarmup(game) {
  const characters = characterWarmupMeshes();
  const ahead = game.camera.getWorldDirection(new THREE.Vector3());
  for (const [i, mesh] of characters.entries()) {
    mesh.position.copy(game.camera.position).addScaledVector(ahead, 4);
    mesh.position.x += i;
    game.scene.add(mesh);
  }
  return characters;
}

export function removeCharacterWarmup(characters) {
  for (const mesh of characters) {
    mesh.removeFromParent();
    mesh.skeleton.dispose();
  }
}
