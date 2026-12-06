# E130 · Barvy oblohy a mlhy

Porovnání na MacBooku s M4 dne 6. 12. 2026 proti revizi `7bc077b`. Hra si při načtení připraví 15 odstínů pro obzor, vrchol oblohy, sluneční záři a mraky. Při změně herního času smíchá potřebné odstíny přímo ve stávajících barvách vykreslovače. Stejnou barvu obzoru používají vzdálené objekty v mlze i odrazy na vodě.

## Průběh dne

V místním Chromiu s hardwarovým WebGPU jsme ověřili všech 1 440 minut 17. listopadu 2026, postupně za jasna, deště a mlhy. Pro odečet barvy obzoru jsme použili běžnou mlhu scény (volba `?fog=0` vypíná efekt vzdušné perspektivy). Ve všech 4 320 stavech se přesně shodovaly tři barevné složky obzoru, vrcholu oblohy, slunce a světlé i stinné části mraků. Shodovaly se také obě mezní vzdálenosti mlhy a podíl atmosférického rozptylu.

Během samotného volání `Environment.setHour()` jsme počítali různé objekty `THREE.Color`, které přijaly číselnou barvu prostřednictvím `Color.set()` při konstrukci. Původní verze jich vytvořila deset při každém přepočtu, celkem 43 200. Upravená verze měla paletu už načtenou a při přepočtech nevytvořila žádný.

Na náměstí Republiky jsme navíc pořídili referenční pohled ve vysoké předvolbě v 7.15 za jasna s běžnou vzdušnou perspektivou. Průměrný rozdíl barevné složky mezi dekódovanými snímky JPEG byl 0,33 na stupnici 0–255. [Svítání před úpravou](svitani-pred.jpg) · [Svítání po úpravě](svitani-po.jpg)

## Jízda za ranní mlhy

Nástroj `tools/measure_map.mjs` měřil desetisekundové jízdy ve vysoké předvolbě při rozlišení 1 920 × 1 080, v 7.15 s pevně nastavenou mlhou. Volby `--camera=car-behind --paced --allocations` sledují také práci grafické karty a úklid paměti. P95 udává hodnotu, pod kterou se vešlo 95 % naměřených časů.

| Běh | Dráha (m) | Snímky/s | Snímky nad 50 ms | Příprava P95 (ms) | GPU P95 (ms) | Nejdelší úklid paměti (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Před 1 | 106 | 59,6 | 0 | 6,9 | 14,35 | 1,43 |
| Po 1 | 103 | 59,2 | 1 | 6,8 | 16,32 | 1,74 |
| Po 2 | 103 | 59,2 | 1 | 6,7 | 15,14 | 1,66 |
| Před 2 | 105 | 59,5 | 0 | 6,8 | 14,61 | 1,46 |

Méně dočasných barev nepřineslo v těchto jízdách měřitelné zrychlení. V obou dvojicích klesl čas přípravy obrazu o 0,1 ms, ale dál přesahoval rozpočet 6 ms. Čas GPU po změně vzrostl v první dvojici o 13,7 % a ve druhé o 3,6 %. Úprava mění práci procesoru při přepočtu času, vykreslovač dostává stejné barvy. Jízdy měly mírně odlišnou délku a příčinu rozdílu času GPU z nich nelze určit. Obě verze překročily rozpočet GPU 12 ms a nejdelší úklid paměti byl po úpravě o 0,20–0,31 ms delší.

## Místní kontroly

Prošlo všech 794 testů JavaScriptu a 19 vybraných scénářů v Chromiu s WebGPU. Nový test ověřil hodnoty pěti barev za deštivého svítání, v poledne, o půlnoci, po návratu ke svítání i po přepnutí na jasno. Prošly také nízká grafická předvolba, dotykové ovládání, lint, formát a produkční sestavení. Sestavení dál upozorňuje na balík JavaScriptu nad 900 kB.
