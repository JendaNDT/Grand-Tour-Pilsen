# E130 · Překážky před kamerou při pohledu shora

Místní měření 6. 12. 2026 na MacBooku s M4. Výchozí revize `a4be80e`. Kamera používá stejnou pracovní paměť pro následující snímky. V každém dotazu označí už prověřené budovy a části mostu. Pokud stejnou silnici nebo kolej protne vícekrát, předá ke zprůhlednění nejbližší zásah od hráče.

## Shoda při chůzi a jízdě

V Chromiu jsme v obou produkčních sestaveních postupně navštívili čtyři místa. Nízká předvolba, jasno, 17. listopadu v 10 hodin, obraz 1 280 × 720. Po načtení okolí jsme na každém místě provedli 90 aktualizací kamery po 1/60 s.

| Pohled | Co kamera v obou verzích zprůhlednila |
| --- | --- |
| Chodec u domu poblíž náměstí | Pouze dům `b:86004` |
| Auto pod Pattonovým mostem | Dvě části silnice a jednu kolej, `r:255`, `r:25521` a `l:120` |
| Auto na vozovce Pattonova mostu | Vozovka zůstala plná |
| Auto pod Rondelem | Pouze mostovku `r:4075` |

Všech 360 aktualizací zachovalo pohled shora. Shodovalo se pořadí překážek a všechny čtyři hodnoty každého zásahu (souřadnice a poloha na úsečce). Při předání 270 neprázdných výsledků ke zprůhlednění jsme původně napočítali 270 různých map výsledků a 360 různých objektů s bodem zásahu. Po úpravě kamera použila jednu mapu a tři body. Počítali jsme identitu objektů viditelných při předání výsledku, nikoli všechny alokované bajty hry.

Pod mostem mají oba snímky totožný obsah i jako soubory JPEG. [Před úpravou](pattonuv-most-pred.jpg) · [Po úpravě](pattonuv-most-po.jpg)

Na skutečných datech města jsme navíc porovnali původní a upravený výpočet v 6 000 různých směrech a výškách kolem domu, mostu a Rondelu. Pro každé místo jsme posouvali začátek úsečky po oblouku do vzdálenosti 18 metrů a měnili výšku koncového bodu o 14 až 27 metrů. Ve 4 278 dotazech ležela mezi hráčem a kamerou alespoň jedna překážka. Shodovalo se všech 2 636 zásahů budov i 3 369 zásahů mostovek včetně pořadí a souřadnic. Dvě pole pro značky návštěv v tomto světě obsadila 212 140 bajtů. Hra je vytvoří při prvním použití zprůhlednění.

## Desetisekundová jízda s pohledem shora

Nástroj `tools/measure_map.mjs` běžel s volbami `--camera=car-overhead --paced --allocations` ve vysoké předvolbě za jasného počasí. Všechny čtyři jízdy použily hardwarové WebGPU a obraz 1 920 × 1 080. V každém měřeném snímku byla kamera v pohledu shora.

| Jízda | Dráha (m) | Snímky/s | Snímky nad 50 ms | Logika P95 (ms) | Příprava P95 (ms) | GPU P95 (ms) | Nejdelší úklid paměti (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Před 1 | 105 | 59,7 | 0 | 0,9 | 5,0 | 10,49 | 0,85 |
| Po 1 | 105 | 59,7 | 0 | 0,9 | 5,2 | 10,55 | 0,93 |
| Po 2 | 103 | 59,3 | 1 | 2,1 | 5,3 | 12,19 | 1,18 |
| Před 2 | 103 | 59,3 | 1 | 2,1 | 5,6 | 11,73 | 1,24 |

V obou dvojicích se shodla snímková frekvence i počet dlouhých snímků. Nejdelší pauza úklidu paměti se v první dvojici prodloužila a ve druhé zkrátila. Měření celé hry tedy neprokázalo kratší pauzy. Fyzika a příprava obrazu splnily rozpočty ve všech jízdách. V obou jízdách druhé dvojice přesáhla logika rozpočet 2 ms, po úpravě GPU také překročilo 12 ms o 0,19 ms. Ve druhé dvojici byla po úpravě fyzika na 1,5 místo 1,3 ms. V první dvojici byla v obou případech na 1,2 ms. Příčinu rozdílu mezi jízdami nedokážeme oddělit od běžného kolísání.

## Místní kontroly

Prošlo všech 786 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. Dvě nové zkoušky hlídají opakované použití bodů, nejbližší zásah u více částí téže mostovky, neoznačenou mostovku a obnovení značek návštěv po 65 535 dotazech. Samostatný dotaz si může ponechat vlastní výsledek.

V Chromiu prošlo sedm cílených scénářů kamery a všech patnáct základních scénářů. Pokryly také vypnuté zprůhlednění, tunel, změnu kvality, uložení volby a dotykové ovládání.
