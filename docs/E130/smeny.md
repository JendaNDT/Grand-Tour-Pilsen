# E130 · Kontrola překážek při řízení směny MHD

Místní porovnání s revizí `da5bdf0` na MacBooku s M4, 6. 12. 2026. Při řízení linkového vozu se nejprve určí odstup od chodce. Pak hra projde blízké spoje MHD a nakonec auta. Z jednoho seznamu do dalšího předá jen dosud nejmenší odstup v metrech. Podle výsledku se stejně jako dřív omezuje rychlost, zobrazuje mezera před vozem a vyhodnocuje zásah ochranné brzdy.

## Minuta jízdy za stejnými překážkami

Původní i upravenou metodu řízení směny jsme spustili nad stejným umělým provozem v krocích 1/60 s. V prvním seznamu bylo jedenáct okolních spojů a řízený vůz, ve druhém čtyřicet aut. V opakovaném cyklu se před vůz dostalo auto, chodec nebo jiný spoj, některá vozidla byla stranou nebo v jiné výšce. V každém kroku jsme porovnali polohu na trase, rychlost, zrychlení, zobrazený odstup, stav a počet zásahů ochranné brzdy i průběžné hodnocení prudké jízdy a překročení rychlosti.

| Řízený vůz | Porovnané kroky | Ujetá dráha v obou verzích | Kroky se stojícím vozem | Zásahy ochranné brzdy |
| --- | ---: | ---: | ---: | ---: |
| Autobus | 3 600 | 145,67 m | 502 | 1 |
| Tramvaj | 3 600 | 131,42 m | 503 | 1 |

Všech osm hodnot se v každém kroku shodovalo. Z počtu průchodů a délek vstupních seznamů vychází, že původní kód vytvořil 7 200 sloučených polí a převzal do nich celkem 374 400 odkazů na vozidla. Upravený kód prochází původní seznamy přímo. Obě verze kontrolují stejný počet vozidel.

Nový test hlídá výběr nejbližší překážky z obou seznamů, přednost bližšího chodce a vynechání vlastního vozu, překážky v jiné výšce i vozidel vedle nebo za vozem. Kontroluje rovněž, že po uvolnění cesty může další překážka znovu vyvolat zásah brzdy.

## Místní kontroly

Prošlo 788 testů JavaScriptu a 20 scénářů v Chromiu. Mezi nimi byly celé směny tramvaje 1, trolejbusu 16 a autobusu 30 včetně obsluhy všech zastávek a připsání odměny. Prošly také lint, formát, kontrola velikosti kódu a produkční sestavení.

## Deset sekund ve směně tramvaje 1

Použili jsme místní měřicí kopii `tools/measure_map.mjs` s volbami `--paced --allocations`. Výchozí nástup cestujícího jsme nahradili nástupem k řízení směny `tram/1/53408/3`. Po zavření dveří a načtení okolí jsme drželi plyn a počítali průchody oběma seznamy. Vysoká předvolba, jasno, 1 920 × 1 080, hardwarové WebGPU.

| Ukazatel | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Ujetá dráha | 56 m | 56 m |
| Snímky/s | 59,9 | 59,9 |
| Snímky nad 50 ms | 0 | 0 |
| Kontroly překážek | 585 | 585 |
| Položky v obou seznamech za všechny kontroly | 17 360 | 17 888 |
| Fyzika / logika P95 (ms) | 0,9 / 0,8 | 0,9 / 0,8 |
| Příprava obrazu / GPU P95 (ms) | 6,8 / 13,70 | 6,8 / 13,63 |
| Nejdelší pauza úklidu paměti (ms) | 2,19 | 2,23 |

V původní jízdě se pro 585 kontrol sestavilo 585 polí. Po úpravě už tato pole nevznikají. Obsazení okolních seznamů v živém provozu mezi jízdami mírně kolísalo. Snímková frekvence vyšla stejně a kratší pauzy úklidu paměti se neprokázaly. Příprava obrazu i GPU v obou jízdách překročily rozpočet 6 a 12 ms.
