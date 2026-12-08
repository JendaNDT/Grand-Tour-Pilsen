# Rozhodnutí: jen WebGPU a odstranění WebGL 2 a Godotu

Datum rozhodnutí: 1. 12. 2026

Autor rozhodl, že hra (tehdy ještě Plzeň naplno, dnes Grand Tour Pilsen) poběží **výhradně přes WebGPU** a že ze hry a repozitáře zmizí jak záložní vykreslování **WebGL 2**, tak archivní verze v enginu **Godot**.

## Co se změnilo

### Vykreslování jen přes WebGPU

- [`src/game/renderer-setup.js`](../src/game/renderer-setup.js):
  - Před spuštěním vykreslovače kontroluje přítomnost `navigator.gpu.requestAdapter` (`hasWebGPU()`).
  - Odstraněn parametr `?renderer=webgl` a zakázán tichý přechod `three.js` na `WebGLBackend` (`renderer._getFallback = null`).
  - Pokud prohlížeč WebGPU nepodporuje nebo adaptér nelze vytvořit, hra zobrazí srozumitelnou českou zprávu s přehledem podporovaných prohlížečů (Chrome / Edge 113+, Chrome na Androidu 121+, Safari 26+, Firefox 141+) a doporučením zkontrolovat hardwarovou akceleraci.
- [`src/game/frame-profiler.js`](../src/game/frame-profiler.js) a [`src/world/postfx.js`](../src/world/postfx.js):
  - Odstraněno záložní měření času GPU pro WebGL (`webglFrameTimer`) a větve kontrolující rozšíření WebGL 2 (`EXT_color_buffer_float`, `OES_draw_buffers_indexed`).
- [`src/fx/particles.js`](../src/fx/particles.js):
  - Ve hře běží výhradně GPU výpočet částic přes WebGPU compute shader; větev na procesoru zůstává jen jako referenční model pro jednotkové testy v Node.js bez GPU.
- Nástroje [`tools/measure_map.mjs`](../tools/measure_map.mjs), [`tools/measure_startup.mjs`](../tools/measure_startup.mjs) a [`tools/reference_views.mjs`](../tools/reference_views.mjs) už nepoužívají `?renderer=webgl` a měří výhradně WebGPU.

### Odstranění verze v Godotu

- Odstraněna složka `godot/` (81 MB, 1 568 souborů), exportní nástroje `tools/godot/` i testy `tests/godot-export.test.js` a `tests/test_godot_check.py`.
- Vyčištěny odkazy v [`eslint.config.js`](../eslint.config.js), [`.prettierignore`](../.prettierignore) a [`tools/node-shim.mjs`](../tools/node-shim.mjs).
- Celá původní verze v Godotu zůstává beze změny v historii Gitu pod anotovanou značkou [`godot-archiv-2026-11-20`](https://github.com/JendaNDT/Grand-Tour-Pilsen/tree/godot-archiv-2026-11-20/godot). Relativní odkazy ze starších protokolů a auditu byly přesměrovány na tuto značku, aby zůstaly funkční.

### Testy a automatické kontroly

- [`playwright.config.js`](../playwright.config.js) obsahuje jediný prohlížečový projekt `webgpu`. Projekt `webgl2`, přepínač `defaultRenderer` a značka `@jen-webgpu` byly odstraněny.
- [`.github/workflows/kontroly.yml`](../.github/workflows/kontroly.yml) spouští základní prohlížečové zkoušky (`@zaklad`) v projektu `webgpu` pod `xvfb-run`.
- [`.github/workflows/uplne-testy.yml`](../.github/workflows/uplne-testy.yml) spouští noční sadu ve 4 částech jen pro `webgpu`.
- [`tests/e2e/renderer.spec.js`](../tests/e2e/renderer.spec.js) nově ověřuje, že bez `navigator.gpu` hra ukáže chybovou zprávu a neotevře WebGL kontext, a že parametr `?renderer=webgl` hru na WebGL 2 nepřepne.
- [`tests/e2e/pizza.spec.js`](../tests/e2e/pizza.spec.js) zkouší obě varianty předání (včas i pozdě s chybou uložení) ve WebGPU, aby se po zrušení projektu `webgl2` neztratilo pokrytí.
- Přidán jednotkový test [`tests/renderer-setup.test.js`](../tests/renderer-setup.test.js).

## Ověření

- `npm run lint`, `npm run format:check`, `node tools/code_metrics.mjs` — vše bez varování a chyb
- `npm test` — 583 / 583 (včetně `tests/renderer-setup.test.js` a `tests/docs.test.js`)
- `npm run test:python` — 49 testů, OK (1 přeskočen)
- `npm run build` — produkční sestavení do `dist/` bez chyby
- Prohlížečové zkoušky v projektu `webgpu` (`xvfb-run -a ... --project=webgpu --headed --trace off`):
  - `tests/e2e/webgpu-start.spec.js` — prošlo
  - `tests/e2e/renderer.spec.js` (`bez WebGPU` pro chybějící rozhraní i nedostupný adaptér a ignorování `?renderer=webgl`) — 3 / 3 prošly
  - Sada `@zaklad` běží automaticky v kontrole `prohlizec` na GitHubu před sloučením do `main`
