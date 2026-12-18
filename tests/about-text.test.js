import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { aboutHtml, helpHtml } from '../src/game/about-text.js';
import pkg from '../package.json' with { type: 'json' };

test('nápověda vybere ovládání a ladicí klávesy podle režimu', () => {
  assert.match(helpHtml({ touch: true, debug: false }), /Páčka vlevo/);
  assert.match(helpHtml({ touch: false, debug: true }), /F8 · F9/);
  assert.doesNotMatch(helpHtml({ touch: false, debug: false }), /F8 · F9|Páčka vlevo/);
});

test('O hře uvádí knihovny, zdroje dat a verzi hry', () => {
  const html = aboutHtml({}, 'WebGPU', 'zkouška');
  assert.match(html, /verze zkouška/);
  assert.match(html, /Aktuální vykreslování: <strong>WebGPU<\/strong>/);
  const names = { three: 'three.js', 'jolt-physics': 'Jolt Physics' };
  for (const [name, version] of Object.entries(pkg.dependencies)) {
    assert.ok(html.includes((names[name] ?? name) + ' ' + version), name);
  }
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const sources = readme.split('## Zdroje a licence dat\n')[1].split('\n## ')[0];
  // Některé odkazy v README vedou na jinou stránku téhož zdroje než poděkování ve hře.
  const aliases = new Map([
    ['https://pmdpbike.admin.freebike.com/api/gbfs/v30/station_information', 'PMDP / Freebike'],
    ['https://github.com/MobilityData/gbfs/blob/v3.0/gbfs.md#system_informationjson', 'GBFS 3.0'],
    ['https://github.com/jrouwe/JoltPhysics.js/blob/main/LICENSE', 'Jorrit Rouwe, licence MIT'],
    ['https://github.com/mrdoob/three.js/tree/r187', 'three.js'],
    ['https://github.com/micromatch/picomatch', 'picomatch'],
    ['https://www.cuzk.cz', 'ČÚZK'],
    ['https://aoc.archi/cs/projekt/20/tri-kasny-pro-namesti-republiky-v-plzni/description', 'Aoc architekti'],
    ['https://www.openstreetmap.org/way/109759707', 'Lochotínský pavilonek'],
    ['https://opendata.plzen.eu/public/opendata/dataset/37', 'volné užití'],
    ['https://www.hrejbrno.cz/', 'HrejBrno.cz'],
  ]);
  for (const [, url] of sources.matchAll(/\]\((https?:\/\/[^)]+)\)/gu)) {
    assert.ok(html.includes(aliases.get(url) ?? url), url);
  }
  for (const credit of [
    'RÚIAN',
    'DMP 1G',
    'DMR 5G',
    'DTM Plzeňského kraje',
    'SUDOP Praha',
    'Wikimedia Commons',
    'Aisano',
    'Txllxt TxllxT',
    'Honza Groh',
    'Křížky a vetřelci',
    'Sochy a města',
    'GEOREAL',
    'ODbL',
    'CC BY-SA',
  ]) {
    assert.ok(html.includes(credit), credit);
  }
});

test('O hře i README uvádějí podklady postav MakeHuman pod CC0 (E144)', () => {
  const html = aboutHtml({}, 'WebGPU', 'zkouška');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const sources = readme.split('## Zdroje a licence dat\n')[1].split('\n## ')[0];
  for (const credit of [
    'MakeHuman',
    'MPFB2',
    'anny 0.6.2',
    'ara3d-data 1.3.0',
    'E144',
    'CC0 1.0',
    'https://creativecommons.org/publicdomain/zero/1.0/',
    'https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md',
    'ochranné známky',
  ]) {
    assert.ok(html.includes(credit), `O hře: ${credit}`);
    assert.ok(sources.includes(credit), `README: ${credit}`);
  }
  assert.match(sources, /Clothes \(any MHCLO-based asset\)/);
});

test('O hře i README uvádějí postavy profesí Rocketbox pod MIT (E145)', () => {
  const html = aboutHtml({}, 'WebGPU', 'zkouška');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const sources = readme.split('## Zdroje a licence dat\n')[1].split('\n## ')[0];
  for (const credit of [
    'Microsoft Rocketbox',
    'E145',
    'licencí MIT',
    'Copyright (c) 2020 Microsoft',
    'https://github.com/microsoft/Microsoft-Rocketbox',
    '0943055db6ec570bcef9f2c8b41c9e5467c808f9',
    'rocketbox-mit.txt',
    'odznaky',
  ]) {
    assert.ok(html.includes(credit), `O hře: ${credit}`);
    assert.ok(sources.includes(credit), `README: ${credit}`);
  }
  const licence = readFileSync(new URL('../public/licence/rocketbox-mit.txt', import.meta.url), 'utf8');
  assert.match(licence, /MIT License/);
  assert.match(licence, /Copyright \(c\) 2020 Microsoft/);
});

test('O hře i README uvádějí stanoviště řidiče a sklo kabiny jako vlastní tvorbu (E147)', () => {
  const html = aboutHtml({}, 'WebGPU', 'zkouška');
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');
  const sources = readme.split('## Zdroje a licence dat\n')[1].split('\n## ')[0];
  for (const credit of ['E147', 'sedačka, pult, volant a jízdní páka', 'průhledné sklo kabiny']) {
    assert.ok(html.includes(credit), `O hře: ${credit}`);
    assert.ok(sources.includes(credit), `README: ${credit}`);
  }
});

test('obě varianty nápovědy uvádějí stejné ovládání Xbox a PlayStation', () => {
  for (const touch of [false, true]) {
    const html = helpHtml({ touch, debug: false });
    assert.match(html, /Xbox · PlayStation/);
    assert.match(html, /A · ✕/);
    assert.match(html, /Create \/ Options/);
  }
});
