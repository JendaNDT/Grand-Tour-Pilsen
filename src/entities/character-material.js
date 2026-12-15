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
//
// Profese z Rocketboxu (E145) mají druhou dvojici materiálů se stejnými uzly a vlastním atlasem
// public/textures/postavy/atlas-profese.webp. Ten nese skutečnou barvu v sRGB (colorSpace SRGBColorSpace,
// GPU ji převede na lineární při čtení, kód shaderu je stejný jako u chodců), vrchol L0 a L1 lineárně 0,5
// a vrchol L2 průměrnou barvu stěny. Neutrální textura profesí je (188, 188, 188) v sRGB, tedy 0,5
// lineárně jako neutrální plocha atlasu profesí.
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
// Atlas profesí (E145): šířka × výška, poloviční má stejné UV.
export const PROFESSION_ATLAS = Object.freeze({
  plny: 'textures/postavy/atlas-profese.webp',
  pul: 'textures/postavy/atlas-profese-pul.webp',
});
export const PROFESSION_ATLAS_SIZE = Object.freeze({
  plny: Object.freeze([2048, 1920]),
  pul: Object.freeze([1024, 960]),
});
export const PROFESSION_NEUTRAL_TEXEL = Object.freeze([188, 188, 188, 255]);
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
 * Velikost atlasu profesí (E145): telefon v každé předvolbě a nízká předvolba stáhnou poloviční
 * (1024 × 960, stejné UV), ostatní plný (2048 × 1920).
 */
export function professionAtlasSize(quality, phone) {
  return phone || quality === 'low' ? 'pul' : 'plny';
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
// v uzlu nezakládá novou pipeline. Atlas chodců je datový (NoColorSpace), atlas profesí sRGB.
function configure(texture, colorSpace = THREE.NoColorSpace) {
  texture.colorSpace = colorSpace;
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

// Dvě sady: chodci MakeHuman (E144) a profese z Rocketboxu (E145). Liší se jen atlasem a jménem.
const KINDS = {
  postavy: {
    files: CHARACTER_ATLAS,
    size: (size) => [CHARACTER_ATLAS_SIDE[size], CHARACTER_ATLAS_SIDE[size]],
    neutral: NEUTRAL_TEXEL,
    colorSpace: THREE.NoColorSpace,
    material: 'postava',
    warning: 'Atlas postav se nepodařilo načíst, zůstanou barvy palety.',
  },
  profese: {
    files: PROFESSION_ATLAS,
    size: (size) => PROFESSION_ATLAS_SIZE[size],
    neutral: PROFESSION_NEUTRAL_TEXEL,
    colorSpace: THREE.SRGBColorSpace,
    material: 'profese',
    warning: 'Atlas profesí se nepodařilo načíst, profese zůstanou v barvách L2.',
  },
};

function neutralTexture(kind) {
  const tex = new THREE.DataTexture(new Uint8Array(KINDS[kind].neutral), 1, 1);
  tex.name = kind + '-neutralni';
  return configure(tex, KINDS[kind].colorSpace);
}

function atlasTexture(kind, image) {
  const tex = new THREE.Texture(image);
  tex.name = kind + '-atlas';
  tex.anisotropy = 4;
  return configure(tex, KINDS[kind].colorSpace);
}

/** Neutrální textura 1×1 (128, 128, 128, 255): barva = barva palety. */
export const neutralCharacterTexture = () => neutralTexture('postavy');
/** Textura atlasu z obrázku (ImageBitmap) se stejným nastavením jako neutrální. */
export const characterAtlasTexture = (image) => atlasTexture('postavy', image);
/** Neutrální textura profesí 1×1 (188, 188, 188, 255) v sRGB, tedy 0,5 lineárně. */
export const neutralProfessionTexture = () => neutralTexture('profese');
/** Textura atlasu profesí v sRGB se stejným nastavením jako neutrální textura profesí. */
export const professionAtlasTexture = (image) => atlasTexture('profese', image);

const sets = {};
const atlasStates = {
  postavy: { size: null, ready: false, loading: null },
  profese: { size: null, ready: false, loading: null },
};

function materialsFor(kind) {
  if (sets[kind]) return sets[kind];
  const atlas = texture(neutralTexture(kind), uv());
  const vertex = vertexColor();
  // Kalibrace je uniforma, aby šla při měření jasu doladit bez nové pipeline.
  const gain = uniform(2 * CHARACTER_GAIN);
  const color = atlas.rgb.mul(sRGBTransferEOTF(vertex.rgb)).mul(gain);
  const name = KINDS[kind].material;
  const make = (l0) => {
    const material = new THREE.MeshStandardNodeMaterial({ side: l0 ? THREE.DoubleSide : THREE.FrontSide });
    material.name = name + (l0 ? '-L0' : '-L1');
    material.colorNode = color;
    material.roughnessNode = vertex.a;
    material.metalnessNode = float(0);
    material.userData.atlas = atlas;
    // Stejné nastavení jako u chodců i u profesí (atlas profesí má alfu 255): stejný kód shaderu.
    if (l0) {
      material.opacityNode = atlas.a;
      material.alphaTest = CHARACTER_ALPHA_TEST;
    }
    return material;
  };
  sets[kind] = { L0: make(true), L1: make(false), atlas, gain };
  return sets[kind];
}

/** Sdílené materiály { L0, L1 }, uzel atlasu a uniforma 2 × kalibrace (vznikají jednou). */
export const characterMaterials = () => materialsFor('postavy');
/** Sdílené materiály profesí { L0, L1 } se stejnými uzly a atlasem profesí (E145). */
export const professionMaterials = () => materialsFor('profese');

/** Materiál pro výsledek characterMaterialSpec. */
export function characterMaterial(spec) {
  return characterMaterials()[spec.material];
}
/** Materiál profese pro výsledek characterMaterialSpec. */
export function professionMaterial(spec) {
  return professionMaterials()[spec.material];
}

/** Je načtený atlas (ne neutrální textura)? L0 se smí použít až potom. */
export const characterAtlasReady = () => atlasStates.postavy.ready;
/** Načítaná nebo načtená velikost atlasu ('plny' | 'pul'), null bez atlasu. */
export const characterAtlasLoaded = () => atlasStates.postavy.size;
/** Je načtený atlas profesí? Do té doby mají profese jen barvy vrcholů L2. */
export const professionAtlasReady = () => atlasStates.profese.ready;
/** Načítaná nebo načtená velikost atlasu profesí ('plny' | 'pul'), null bez atlasu. */
export const professionAtlasLoaded = () => atlasStates.profese.size;

/**
 * Načte atlas dané velikosti ('plny' | 'pul') přes graphicAsset (kontrola otisku) a vymění ho v uzlu
 * materiálu. size null atlas nestahuje a vrátí neutrální texturu. Chyba (404, cizí otisk, rozměr)
 * hru nezastaví: zůstane neutrální textura a varování v konzoli. Vrací Promise<boolean> (atlas platí).
 */
export const loadCharacterAtlas = (size, options) => loadAtlas('postavy', size, options);
/** Totéž pro atlas profesí (E145). */
export const loadProfessionAtlas = (size, options) => loadAtlas('profese', size, options);

function loadAtlas(kind, size, { base, decode = decodeBitmap } = {}) {
  const { atlas } = materialsFor(kind);
  const state = atlasStates[kind];
  if (size === state.size && state.loading) return state.loading;
  state.size = size;
  if (!size) {
    useTexture(state, atlas, neutralTexture(kind), false);
    state.loading = Promise.resolve(false);
    return state.loading;
  }
  const path = KINDS[kind].files[size];
  const loading = graphicAsset(path, base)
    .then((blob) => decode(blob))
    .then((image) => {
      if (state.loading !== loading) {
        image.close?.();
        return false;
      }
      const [width, height] = KINDS[kind].size(size);
      if (image.width !== width || image.height !== height) {
        image.close?.();
        throw new Error('Nesprávný rozměr atlasu ' + path);
      }
      useTexture(state, atlas, atlasTexture(kind, image), true);
      return true;
    })
    .catch((error) => {
      if (state.loading === loading) console.warn(KINDS[kind].warning, error);
      return false;
    });
  // Dosavadní atlas jiné velikosti má stejné UV a platí, dokud se nový nenačte.
  state.loading = loading;
  return loading;
}

function decodeBitmap(blob) {
  return createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

function useTexture(state, node, tex, ready) {
  const previous = node.value;
  node.value = tex;
  state.ready = ready;
  if (previous !== tex) {
    previous.image?.close?.();
    previous.dispose();
  }
}
