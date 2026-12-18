import { allowed } from './player-state.js';
import { NightLights } from '../world/night-lights.js';
import { QUALITY, IS_MOBILE, PARAMS, DEFAULT_QUALITY, applyQualityProfile } from '../config.js';
import { Environment } from '../world/scene.js';
import { createPostFX } from '../world/postfx.js';
import { addCarLight, setCarAppearanceQuality, updateCharacterAtlas } from '../entities/models.js';
import { adaptiveResolutionEnabled, automaticQuality, PROFILES, resolutionScale } from './graphics-quality.js';
import { canvasPixelRatio } from '../world/image-quality.js';
import { setFoliageEffects } from '../world/vegetation.js';
import { addCharacterWarmup, removeCharacterWarmup } from './warmup.js';

export function renderGame(game) {
  if (!allowed(game, 'render3d') && !allowed(game, 'renderBowling')) return;
  game.renderer.info.reset();
  if (allowed(game, 'renderBowling')) return game.activities.bowling.render(game.renderer, game.camera.aspect);
  const cam = game.camera.position;
  game.precipitation.update(
    game.weather,
    QUALITY.particles,
    !game.particles.enabled ||
      ((game.weather.rain || game.weather.flakes) && game.world.tunnelAt(cam.x, cam.z, cam.y)?.inside),
  );
  if (game.postfx) {
    game.postfx.motion.value = game.motionEnabled;
    if (game.postfx.sunBeams) game.postfx.sunBeams.enabled = game.sunBeamsEnabled;
    if (game.postfx.contactShadows) game.postfx.contactShadows.enabled = game.atmosphereFxEnabled;
  }
  // Pracovní místa (E146): díly v dosahu kamery podle předvolby a lopaty dělníků na dohled.
  game.peds?.crew?.placeShovels(game.roadworksView, game.camera);
  game.roadworksView?.update(cam, QUALITY.name, game.roadworksBodies?.changed);
  game.env.clouds?.render(game.camera);
  game.env.updateSkyLight();
  if (game.nightLights?.cones) game.nightLights.cones.enabled = game.atmosphereFxEnabled;
  game.nightLights?.update(
    game.camera,
    game.chunks.chunks,
    game.vehicles.cars,
    game.env.night,
    game.mode === 'car' ? game.car : null,
    Math.max(game.weather.fog, game.env.morningFog?.value ?? 0),
    game.weather.rain,
  );
  if (game.postfx) game.postfx.render();
  else game.renderer.render(game.scene, game.camera);
}

export function adaptGraphics(game, elapsed, measure) {
  if (
    PARAMS.get('adapt') === '0' ||
    !adaptiveResolutionEnabled(game.graphics, game.graphicsOverride) ||
    !allowed(game, 'adaptGraphics')
  )
    return;
  game.graphicsTime += elapsed;
  game.resolutionTime += elapsed;
  const choosing =
    game.graphicsTime >= 10 && !game.graphicsOverride && game.graphics.choice === 'auto' && !game.graphics.automatic;
  if (game.resolutionTime < 2 && !choosing) return;
  game.resolutionTime = 0;
  const { workMs, gpuMs } = measure(choosing ? 10000 : 2000);
  if (!workMs) return;
  const cpu = workMs.p95,
    gpu = gpuMs?.p95 ?? null;
  if (choosing) {
    const profile = automaticQuality(IS_MOBILE, cpu, gpu);
    game.graphics.automatic = profile;
    void game.changeGraphics(profile).then((applied) => {
      if (!applied) game.graphics.automatic = QUALITY.name;
      game.save();
      game.onGraphicsChanged?.();
    });
    return;
  }
  game.setResolutionScale(resolutionScale(game.resolutionScale, cpu, gpu));
}

export function setResolutionScale(game, scale) {
  const ratio = canvasPixelRatio(QUALITY, devicePixelRatio, IS_MOBILE) * scale;
  game.resolutionScale = scale;
  if (ratio === game.pixelRatio) return false;
  game.pixelRatio = ratio;
  game.renderer.setPixelRatio(ratio);
  game.onResolutionChanged?.();
  return true;
}

export function setAdaptiveResolution(game, enabled) {
  if (game.graphicsBusy || PARAMS.get('adapt') === '0' || (game.graphicsOverride ?? game.graphics.choice) === 'auto')
    return;
  game.graphics.adaptiveResolution = enabled;
  game.resolutionTime = 0;
  if (!enabled && game.setResolutionScale(1) && game.paused) game.render();
  game.save();
}

export async function setGraphicsChoice(game, choice) {
  if (game.graphicsBusy || (choice !== 'auto' && !Object.hasOwn(PROFILES, choice))) return false;
  if (!(await game.changeGraphics(choice === 'auto' ? DEFAULT_QUALITY : choice))) return false;
  game.graphicsOverride = null;
  game.graphics = { ...game.graphics, choice, automatic: null };
  game.graphicsTime = 0;
  game.resolutionTime = 0;
  if (game.setResolutionScale(1) && game.paused) game.render();
  game.save();
  game.onGraphicsChanged?.();
  return true;
}

export async function changeGraphics(game, profile) {
  if (profile === QUALITY.name) return true;
  const previous = QUALITY.name;
  game.graphicsBusy = true;
  try {
    await game.rebuildGraphics(profile);
    return true;
  } catch (error) {
    console.warn('Předvolbu grafiky se nepodařilo použít.', error);
    try {
      await game.rebuildGraphics(previous);
    } catch (restoreError) {
      console.error('Původní grafiku se nepodařilo obnovit.', restoreError);
    }
    return false;
  } finally {
    game.graphicsBusy = false;
  }
}

export async function rebuildGraphics(game, profile) {
  // Nízká předvolba nestahuje vrstvu stromů podle výšky (E130); vyšší si ji dotáhne dřív, než se
  // cokoli zruší. Výpadek sítě přepnutí nezastaví, jen budou stromy jako na nízké.
  if (PROFILES[profile]?.canopyPerChunk > 0) await game.world.ensureCanopy();
  game.postfx?.dispose();
  game.postfx = null;
  game.env.dispose();
  game.nightLights?.dispose();
  applyQualityProfile(profile);
  game.nightLights = QUALITY.pointLights
    ? new NightLights(game.renderer, game.scene, QUALITY.pointLights, QUALITY.headLights)
    : null;
  game.falls.limit(QUALITY.ragdolls);
  updateCharacterAtlas(); // nízká a střední na telefonu mají poloviční atlas postav (E144)
  game.renderer.shadowMap.enabled = QUALITY.shadows;
  game.camera.far = QUALITY.view * 1.35;
  game.camera.updateProjectionMatrix();
  game.setResolutionScale(1);
  game.chunks.applyQuality();
  for (const car of game.vehicles.cars) {
    setCarAppearanceQuality(car.mesh);
    if (QUALITY.carLights) addCarLight(car.mesh, car.type);
    else if (car.mesh.userData.light) car.mesh.userData.light.visible = false;
  }
  game.env = new Environment(game.scene, game.renderer);
  game.env.setFlare(game.flareEnabled);
  setFoliageEffects(game.foliageFxEnabled);
  game.updateWeather();
  game.env.setHour(game.hour, game.clock.day);
  game.env.update(game.camera);
  game.postfx = createPostFX(game.renderer, game.scene, game.camera, game.world, game.env);
  if (game.skidMarks && QUALITY.shadowCascades === 0) game.skidMarks.mesh.visible = false;
  game.applyOptics();
  await game.chunks.prepareStart(game.focus, QUALITY.view);
  // pipeline realistických postav L0 a L1 pro nové stíny a prostředí (E144), ať přepnutí úrovně neztratí snímek
  const characters = addCharacterWarmup(game);
  // vybavení pracovních míst (E146): stíny se mění s předvolbou
  const roadworks = game.roadworksView?.warmupMeshes(game.camera) ?? [];
  await game.env.prepareSkyLight();
  if (game.postfx) await game.postfx.prepare();
  else await game.renderer.compileAsync(game.scene, game.camera);
  game.render();
  removeCharacterWarmup(characters);
  game.roadworksView?.removeWarmup(roadworks);
  game.render();
}

export function resizeGame(game) {
  game.camera.aspect = innerWidth / innerHeight;
  game.camera.updateProjectionMatrix();
  if (game.env.csm?.camera) game.env.csm.updateFrustums();
  game.renderer.setSize(innerWidth, innerHeight);
  if (!game.setResolutionScale(game.resolutionScale)) game.onResolutionChanged?.();
}
