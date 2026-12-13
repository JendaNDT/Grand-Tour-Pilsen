// Materiál realistických postav z MakeHuman (E144, krok 9): atlas textur, světlo oblohy a stíny.
//
// Atlas public/textures/postavy/atlas.webp je datová textura (bez převodu barev, flipY = false):
// barvené ostrovy nesou šedý detail s průměrem 128, kůže poměr k průměrné kůži × 0,5 a průchozí plochy
// (oči) skutečnou lineární barvu, ke které vrchol nese 0,5. Barva vrcholu je sRGB v u8, v alfě drsnost.
// Výsledná lineární barva je atlas.rgb × sRGB→lineární(vrchol.rgb) × 2 × CHARACTER_GAIN.
//
// Dva sdílené materiály mají stejné uzly: L0 je oboustranný s alfa testem 0,5 (alfa atlasu je jen ve
// vlasech), L1 a L2 jsou jednostranné bez alfa testu. Postava je jedna síť s jedním materiálem, takže
// má vždy jedno vykreslovací volání na průchod. Do načtení atlasu, při chybě a s ?textury-postav=0
// vzorkuje uzel neutrální texturu 1×1 (128, 128, 128, 255) a postavy mají jen barvy palety.
import * as THREE from 'three/webgpu';
import { float, sRGBTransferEOTF, texture, uniform, uv, vertexColor } from 'three/tsl';
import { graphicAsset } from '../world/graphic-asset.js';
import { srgbToLinear } from './character-mh.js';

export const CHARACTER_ATLAS = Object.freeze({
  plny: 'textures/postavy/atlas.webp',
  pul: 'textures/postavy/atlas-pul.webp',
});
export const CHARACTER_ATLAS_SIDE = Object.freeze({ plny: 2048, pul: 1024 });
export const NEUTRAL_TEXEL = Object.freeze([128, 128, 128, 255]);
export const CHARACTER_ALPHA_TEST = 0.5;
/**
 * Kalibrace jasu proti postavám E137 (Lambert bez světla oblohy, se zastíněním upečeným v barvách).
 * Standardní materiál navíc bere světlo oblohy (scene.environment) a lesk, takže hrdina v referenčním
 * pohledu (zepředu ze 2,4 m, náměstí Republiky 10. 6. v 10 h, na slunci) vycházel jasnější než E137:
 * s 0,85 obličej +3 %, bunda +12 % a džíny +35 %, s 0,6 −8 %, +3 % a +15 % (lesk tmavé látky se
 * kalibrací nezmenší). Měření: tests/e2e/postavy-mh-material.spec.js, výsledky v docs/codex/stav.md.
 */
export const CHARACTER_GAIN = 0.55;

/**
 * Velikost atlasu podle předvolby: plný (2048²) pro ultra, vysokou a střední na počítači, poloviční
 * (1024², stejné UV) pro střední na telefonu a pro nízkou. quality: 'ultra' | 'high' | 'medium' | 'low'.
 */
export function characterAtlasSize(quality, phone) {
  if (quality === 'low') return 'pul';
  if (quality === 'medium' && phone) return 'pul';
  return 'plny';
}

/**
 * Přepínače adresy: ?textury-postav=0 (atlas se nestáhne, neutrální textura, L0 se nepoužije)
 * a ?stiny-postav=0 (postavy nepřijímají stíny). get(jméno) vrací hodnotu parametru (nebo null).
 */
export function characterSwitches(get) {
  return { textures: get('textury-postav') !== '0', shadows: get('stiny-postav') !== '0' };
}

/**
 * Materiál a stín pro úroveň postavy. L0 se použije jen s texturami a načteným atlasem (jinak L1).
 * Vrací { level, material: 'L0' | 'L1', doubleSided, alphaTest, castShadow, receiveShadow };
 * stín vrhají L0 a L1, přijímají ho všechny úrovně, když ho nevypne ?stiny-postav=0.
 */
export function characterMaterialSpec(level, { textures = true, atlasReady = true, shadows = true } = {}) {
  const l0 = level === 'L0' && textures && atlasReady;
  const used = level === 'L0' && !l0 ? 'L1' : level;
  return {
    level: used,
    material: l0 ? 'L0' : 'L1',
    doubleSided: l0,
    alphaTest: l0 ? CHARACTER_ALPHA_TEST : 0,
    castShadow: used !== 'L2',
    receiveShadow: shadows,
  };
}

/**
 * Tentýž výpočet barvy jako uzel materiálu na CPU: atlas a vrchol jsou bajty 0–255 (vrchol sRGB),
 * výsledek lineární RGB před osvětlením.
 */
export function characterColor(atlas, vertex, gain = CHARACTER_GAIN) {
  return [0, 1, 2].map((c) => (atlas[c] / 255) * srgbToLinear(vertex[c] / 255) * 2 * gain);
}

// Neutrální i načtený atlas mají stejný typ a filtry: na nich závisí kód shaderu, takže výměna textury
// v uzlu nezakládá novou pipeline.
function configure(texture) {
  texture.colorSpace = THREE.NoColorSpace;
  texture.flipY = false;
  texture.premultiplyAlpha = false;
  texture.type = THREE.UnsignedByteType;
  texture.format = THREE.RGBAFormat;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.needsUpdate = true;
  return texture;
}

/** Neutrální textura 1×1 (128, 128, 128, 255): barva = barva palety. */
export function neutralCharacterTexture() {
  const tex = new THREE.DataTexture(new Uint8Array(NEUTRAL_TEXEL), 1, 1);
  tex.name = 'postavy-neutralni';
  return configure(tex);
}

/** Textura atlasu z obrázku (ImageBitmap) se stejným nastavením jako neutrální. */
export function characterAtlasTexture(image) {
  const tex = new THREE.Texture(image);
  tex.name = 'postavy-atlas';
  tex.anisotropy = 4;
  return configure(tex);
}

let shared = null;
const atlasState = { size: null, ready: false, loading: null };

/** Sdílené materiály { L0, L1 }, uzel atlasu a uniforma 2 × kalibrace (vznikají jednou). */
export function characterMaterials() {
  if (shared) return shared;
  const atlas = texture(neutralCharacterTexture(), uv());
  const vertex = vertexColor();
  // Kalibrace je uniforma, aby šla při měření jasu doladit bez nové pipeline.
  const gain = uniform(2 * CHARACTER_GAIN);
  const color = atlas.rgb.mul(sRGBTransferEOTF(vertex.rgb)).mul(gain);
  const make = (l0) => {
    const material = new THREE.MeshStandardNodeMaterial({ side: l0 ? THREE.DoubleSide : THREE.FrontSide });
    material.name = l0 ? 'postava-L0' : 'postava-L1';
    material.colorNode = color;
    material.roughnessNode = vertex.a;
    material.metalnessNode = float(0);
    material.userData.atlas = atlas;
    if (l0) {
      material.opacityNode = atlas.a;
      material.alphaTest = CHARACTER_ALPHA_TEST;
    }
    return material;
  };
  shared = { L0: make(true), L1: make(false), atlas, gain };
  return shared;
}

/** Materiál pro výsledek characterMaterialSpec. */
export function characterMaterial(spec) {
  return characterMaterials()[spec.material];
}

/** Je načtený atlas (ne neutrální textura)? L0 se smí použít až potom. */
export const characterAtlasReady = () => atlasState.ready;
/** Načítaná nebo načtená velikost atlasu ('plny' | 'pul'), null bez atlasu. */
export const characterAtlasLoaded = () => atlasState.size;

/**
 * Načte atlas dané velikosti ('plny' | 'pul') přes graphicAsset (kontrola otisku) a vymění ho v uzlu
 * materiálu. size null atlas nestahuje a vrátí neutrální texturu. Chyba (404, cizí otisk, rozměr)
 * hru nezastaví: zůstane neutrální textura a varování v konzoli. Vrací Promise<boolean> (atlas platí).
 */
export function loadCharacterAtlas(size, { base, decode = decodeBitmap } = {}) {
  const { atlas } = characterMaterials();
  if (size === atlasState.size && atlasState.loading) return atlasState.loading;
  atlasState.size = size;
  if (!size) {
    useTexture(atlas, neutralCharacterTexture(), false);
    atlasState.loading = Promise.resolve(false);
    return atlasState.loading;
  }
  const path = CHARACTER_ATLAS[size];
  const loading = graphicAsset(path, base)
    .then((blob) => decode(blob))
    .then((image) => {
      if (atlasState.loading !== loading) {
        image.close?.();
        return false;
      }
      const side = CHARACTER_ATLAS_SIDE[size];
      if (image.width !== side || image.height !== side) {
        image.close?.();
        throw new Error('Nesprávný rozměr atlasu postav ' + path);
      }
      useTexture(atlas, characterAtlasTexture(image), true);
      return true;
    })
    .catch((error) => {
      if (atlasState.loading === loading)
        console.warn('Atlas postav se nepodařilo načíst, zůstanou barvy palety.', error);
      return false;
    });
  // Dosavadní atlas jiné velikosti má stejné UV a platí, dokud se nový nenačte.
  atlasState.loading = loading;
  return loading;
}

function decodeBitmap(blob) {
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

function useTexture(node, tex, ready) {
  const previous = node.value;
  node.value = tex;
  atlasState.ready = ready;
  if (previous !== tex) {
    previous.image?.close?.();
    previous.dispose();
  }
}
