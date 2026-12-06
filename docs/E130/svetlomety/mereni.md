# E130 · Světlomety okolních aut

Místní porovnání 6. 12. 2026 na MacBooku s M4 proti revizi `b56e20d`. Při nočním vykreslení hra jednou projde auta. V průběžném výběru drží nejvýše osm nejbližších způsobilých vozů do vzdálenosti menší než 145 metrů od kamery. Při shodě rozhoduje původní pořadí aut. Stejný seznam dostanou světlomety i jejich viditelné kužely. Pokud předvolba okolním autům žádná světla nepřiděluje, tento výběr seznam aut vůbec nečte.

## Kontrola světel na ulici

Na skutečnou ulici v herní Plzni jsme v obou produkčních sestaveních umístili hráčův vůz a čtrnáct aut do dvou protisměrných řad. Chromium s hardwarovým WebGPU, vysoká předvolba, jasno, 17. listopadu ve 22 hodin. Pevný pohled využil všech osm světel. [Pohled před úpravou](ulice-pred.jpg) · [Pohled po úpravě](ulice-po.jpg)

Pak jsme pro stejnou scénu vyzkoušeli 1 200 poloh kamery v různých vzdálenostech a výškách. V každé poloze se v obou verzích přesně shodovalo pořadí vybraných vozů, viditelnost světlometů, poloha, bod zamíření a intenzita každého rozsvíceného světla. Shodovaly se i počty a matice vykreslených kuželů. V 859 polohách se využilo všech osm světel, ve 263 jen část a v 78 žádné. Při předání výsledku kuželům jsme napočítali 1 200 různých seznamů před úpravou a jeden po ní.

## Čas samotného výběru

V Node.js jsme obě verze výběru zahřáli 5 000 voláními. Každý měřený běh pak provedl 50 000 výběrů mezi 145 modelovými auty ve 256 opakujících se polohách kamery. Část vozů byla zaparkovaná, skrytá nebo měla vypnutá světla. Před měřením jsme porovnali kompletní výsledek ve všech 256 polohách.

| Běh | Průměr na výběr (µs) |
| --- | ---: |
| Před 1 | 4,79 |
| Po 1 | 0,56 |
| Po 2 | 0,52 |
| Před 2 | 4,89 |

Výběr v této sestavě zabral přibližně o 88–89 % méně času. Jde o čas výběru osmi vozů, celý snímek zahrnuje i přípravu světel a vykreslení města.

## Místní kontroly

Prošlo všech 792 testů JavaScriptu a 17 scénářů v Chromiu. Nové testy pokrývají shodu vzdáleností, výměnu pořadí aut, hranici 145 metrů, převýšení, vyřazení nezpůsobilých vozů i přechod k prázdnému výběru. U předvolby bez přidělených světlometů ověřují, že hra seznam aut vůbec neprochází. V prohlížeči prošly také hráčovy dálkové světlomety a rozsvícení i zhasnutí lampy v centru. Prošly lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení.

## Noční jízda městem

Nástroj `tools/measure_map.mjs` s volbami `--camera=car-behind --paced --allocations` měřil desetisekundové jízdy ve vysoké předvolbě za jasna ve 22 hodin. Obraz měl 1 920 × 1 080 bodů.

| Běh | Dráha (m) | Snímky/s | Snímky přes 50 ms | Příprava P95 (ms) | GPU P95 (ms) | Nejdelší úklid paměti (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Před 1 | 96 | 56,9 | 2 | 4,7 | 14,48 | 1,60 |
| Po 1 | 103 | 59,2 | 1 | 4,7 | 14,62 | 1,34 |
| Po 2 | 103 | 59,2 | 1 | 4,7 | 12,52 | 1,74 |
| Před 2 | 103 | 59,2 | 1 | 4,7 | 11,80 | 1,38 |

V první dvojici původní verze ujela kratší dráhu. Ve druhé se dráha i snímková frekvence shodly. Čas GPU byl po úpravě v obou dvojicích mírně vyšší a překročil rozpočet 12 ms. Příprava obrazu byla shodná. Fyzika (0,7–0,9 ms P95) a logika (0,5–0,6 ms P95) byly pod rozpočtem. Nejdelší pauza úklidu paměti se v jedné dvojici zkrátila a ve druhé prodloužila. Z těchto jízd nelze určit, nakolik rozdíly v těchto časech souvisejí se samotným výběrem světel.
