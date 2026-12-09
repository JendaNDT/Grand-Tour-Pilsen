# Stav rozpracované etapy

**E133 · Přístřešek zastávky z Blenderu** ([zadání](E133.md)), větev `claude/pensive-mccarthy-s9gyvl`.

## Hotovo

1. Skript Blenderu 5.3 `tools/blender/pristresek_zastavky.py` postaví přístřešek (536 trojúhelníků, 4 díly
   pojmenované jako kolize) a uloží GLB, náhledy a scénu `.blend`. GLB se po exportu přepíše do pevného
   pořadí, protože exportér Blenderu občas přeskládal vrcholy. Otisk `a740f616…` je stejný v cloudu
   (bpy 5.3.0 z PyPI, Linux) i v Blenderu 5.3.0 na Macu autora.
2. Hra čte GLB vlastní čtečkou (`src/util/glb.js`, `src/world/street-models.js`) jako volitelnou podepsanou
   vrstvu. `?modely=0` nebo chyba vrací původní kvádry. Kolize a rozbíjení skla se nemění.
3. Testy: `tests/street-models.test.js` (7 nových), `tests/test_pristresek_zastavky.py` (bez Blenderu se
   přeskočí). Test odhalil patky přesahující půdorys o 4 cm, zmenšeny na 14 cm.

## Zbývá

- Změřit rozpočet vykreslování a pořídit snímky ze hry před a po.
- Protokol `docs/E133.md`, přesun shrnutí do `historie.md`.

## Poslední testy

- `npm test`: 871 z 871 před přidáním nových testů; nové a dotčené soubory 26 z 26.
- `npm run lint`, `npm run format:check`, `npm run build`: prošly.
- Prohlížeč (`xvfb-run`, `--headed`): `stop-boards.spec.js` 2 z 2, `street-collision.spec.js` 2 z 2.
  `budget.spec.js` vypršel časový limit 90 s v softwarovém WebGPU, měří se znovu s delším limitem.
