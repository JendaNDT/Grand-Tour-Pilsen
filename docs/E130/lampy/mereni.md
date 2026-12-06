# E130 · Veřejné osvětlení

Místní srovnání na MacBooku s M4 dne 6. 12. 2026. Výchozí sestavení bylo z revize `f4fe857`. Upravená verze vynechává automatický výpočet místní matice u dvou pevných objektů v každé dlaždici s osvětlením. Jednotlivé sloupy a závěsy mají polohu uloženou odděleně, takže jejich ulomení a opětovné postavení dál funguje přes původní mechanismus.

## Náměstí Republiky

V Chromiu s hardwarovým WebGPU jsme načetli denní a noční pohled z `tools/reference-views.json`. Obě verze měly předvolbu Ultra, jasno, datum 17. 11. 2026 a obraz 1 280 × 720. V každém pohledu jsme osmkrát vykreslili ustálenou scénu a v každém snímku spočítali skutečná volání `updateMatrix()` u skupin lamp, jejich společných modelů a světelných ploch na zemi.

| Pohled | Načtené lampy / dlaždice s lampami | Přepočty za snímek před → po | Vykreslovací volání před i po | Trojúhelníky před i po |
| --- | ---: | ---: | ---: | ---: |
| 10.00 | 4 504 / 128 | 256 → 0 | 736 | 1 205 177 |
| 22.00 | 4 504 / 128 | 256 → 0 | 313 | 457 406 |

Výsledek byl stejný ve všech osmi snímcích. Dříve se v každé dlaždici přepočítala skupina a společný model lamp. Světelné plochy na zemi už měly pevnou polohu před úpravou. Na snímcích zůstaly sloup v popředí, jeho svítidlo i osvětlená dlažba na stejném místě.

| Pohled | Před úpravou | Po úpravě |
| --- | --- | --- |
| Den | [Náměstí v 10.00](namesti-den-pred.jpg) | [Náměstí v 10.00](namesti-den-po.jpg) |
| Noc | [Náměstí ve 22.00](namesti-noc-pred.jpg) | [Náměstí ve 22.00](namesti-noc-po.jpg) |

## Noční jízda

`tools/measure_map.mjs`, kamera za autem, 1 920 × 1 080, Ultra, jasno, 17. 11. ve 22.00. Každá jízda trvala deset sekund. Předvolba byla pevná, snímky synchronizované s displejem. Verze se vystřídaly v pořadí před, po, po, před.

| Jízda | Ujeto | Snímky/s | Příprava obrazu (P95) | GPU (P95) |
| --- | ---: | ---: | ---: | ---: |
| Před 1 | 81 m | 51,7 | 4,8 ms | 13,11 ms |
| Po 1 | 101 m | 55,9 | 4,9 ms | 19,33 ms |
| Po 2 | 101 m | 50,5 | 5,5 ms | 24,51 ms |
| Před 2 | 101 m | 48,4 | 5,5 ms | 29,95 ms |

První jízda před úpravou skončila o 20 m dříve. Čas GPU rostl v pořadí měření, včetně posledního běhu s původní verzí. Všechny čtyři jízdy překročily rozpočet GPU 12 ms a vešly se do 6 ms na přípravu. Z těchto jízd nelze připsat rozdíl v plynulosti úpravě lamp.

Ve stejném pevném pohledu na noční náměstí jsme navíc změřili samotný čas GPU nástrojem `tools/measure_views_gpu.mjs` ve třech kolech se střídáním pořadí. Průměr tří mediánů byl 6,20 ms před úpravou a 6,27 ms po ní (+1,1 %).

## Místní kontroly

Prošlo 775 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo devět cílených scénářů (včetně čtyř předvoleb a osmi referenčních pohledů) a všech patnáct scénářů základní sady. Náraz autem, zhasnutí, návrat na místo a oprava ve čtyři ráno prošly také na softwarovém WebGPU.
