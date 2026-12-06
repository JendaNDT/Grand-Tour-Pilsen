# E130 · Geometrie výjezdů z křižovatek

Srovnání s revizí `41b44e1` na MacBooku s M4 dne 6. 12. 2026. Hra uchovává nejvýše 1 024 tvarů výjezdů ve 256 skupinách po čtyřech. Po zaplnění skupiny přepíše její nejdéle nepoužitou položku. Už vytvořené úseky silnice může při přepisu využít znovu.

Při opakovaném dotazu se nevytváří textový klíč ani pomocné pole. Číslo úseku silnice a celé metry určují skupinu. Před použitím geometrie hra porovná původní přesný pruh, začátek i konec výjezdu. Poloha překážek a rychlost vozidel se kontrolují při každém rozhodnutí řidiče.

## Klatovská třída

V pondělí 9. 11. v 7.30 jsme na obou sestaveních spustili stejnou minutu provozu. Hra běžela ve vysoké předvolbě, s jasným počasím, semínkem 1729 a krokem 1/60 s. Počítali jsme volání `exitSegments` a při nich volání `world.edgePoint`, které vrací skutečný bod na silnici.

| Za jednu herní minutu | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Dotazy na tvar výjezdu | 24 413 | 24 413 |
| Výpočty geometrie | 74 | 74 |
| Vzorkované body na silnici | 314 | 314 |
| Sestavené textové klíče pro dotazy | 24 413 | 0 |

Během této jízdy se původní paměť nezaplnila. Ve všech dvanácti pětisekundových záznamech se do milimetru shodovaly polohy aut, MHD a chodců. Po minutě jsme porovnali i stejný pohled na kolonu. [Před úpravou](klatovska-pred.jpg) · [Po úpravě](klatovska-po.jpg)

## Zaplnění paměti

V samostatné místní zkoušce se střídal jeden často používaný výjezd s 2 200 různými výjezdy. Všechny měly čtyři úseky. V obou verzích proběhlo 4 400 dotazů ve stejném pořadí. Počítali jsme různé objekty geometrie a úseků, které obě verze během zkoušky vrátily.

| V zátěžové zkoušce | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Výpočty často používaného výjezdu | 3 | 1 |
| Použité objekty geometrie | 2 203 | 895 |
| Použité objekty jednotlivých úseků | 8 812 | 3 580 |

Nové nebo delší výjezdy mohou při prvním použití potřebovat další místo. U již uloženého shodného výjezdu stačí číselné porovnání.

## Výkon celé hry

Čtyři desetisekundová měření ve vysoké předvolbě, s obrazem 1 920 × 1 080 a 40 fyzikálními auty. Nástroj `tools/measure_map.mjs` běžel s přepínači `--rush --paced`, v pořadí uvedeném v tabulce.

| Běh | Snímky/s | Logika P95 | Fyzika P95 za snímek | Příprava obrazu P95 | GPU P95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Před 1 | 59,8 | 0,9 ms | 2,5 ms | 7,7 ms | 14,29 ms |
| Po 1 | 59,8 | 0,9 ms | 2,4 ms | 8,0 ms | 15,14 ms |
| Po 2 | 59,8 | 1,0 ms | 3,2 ms | 8,5 ms | 14,35 ms |
| Před 2 | 50,6 | 1,6 ms | 10,1 ms | 13,7 ms | 21,89 ms |

První tři běhy dosáhly 59,8 snímku/s. Poslední běh původní verze zpomalil, příčina kolísání nebyla určena. Přínos pro celkovou plynulost se z těchto běhů nedá spolehlivě vyčíslit. Po úpravě se logika i fyzika vešly do rozpočtu, příprava obrazu a grafická karta zůstaly nad cílem.

V samostatné dvojici desetisekundových běhů s `--allocations` přiřadil vzorkovací nástroj původní metodě `exitSegments` přibližně 426 kB. V nové verzi se metoda pod tímto názvem mezi zachycenými alokacemi neobjevila. Jde o výběrové měření produkčního sestavení. Nejdelší pauza úklidu paměti celé hry byla 1,87 ms před úpravou a 1,82 ms po ní.

## Místní kontroly

Prošlo všech 784 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. Čtyři nové testy ověřují přesné rozměry u nárazníku i boku vozu, zachování často vyhledávané trasy, opětovné využití úseků a geometrii zalomené silnice. V Chromiu s hardwarovým WebGPU prošlo 22 základních a cílených scénářů včetně minutového otisku jízdy, čekání před obsazeným výjezdem a objíždění vraku.
