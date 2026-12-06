# E130 · Výkon vykreslení a rychlost startu

Rozpracovaný krok 1 ze [zadání E130](E130.md). Výchozí hra je `721f1fe` po sloučení E128 a E129. Měření na MacBooku 5. 12. 2026 proběhlo nad produkčním sestavením.

## Jak zopakovat výchozí měření

- Apple M4 na napájecím adaptéru, Chromium 159, hardwarové WebGPU přes Metal, okno 1 920 × 1 080. Každý scénář pracuje s pevnou počáteční polohou, semínkem 1729, jasným počasím, vypnutou adaptivní kvalitou a pondělím 9. 11. v herních 7:30.
- Pro jízdu nastav v adrese hry `?quality=high&weather=clear&date=2026-11-09&hour=7.5` a spusť `node tools/measure_map.mjs '<adresa hry>' --camera=car-behind --paced`. Stejnou jízdu zopakuj s `quality=ultra`.
- Pro Klatovskou nahraď `--camera=car-behind` přepínačem `--rush`. Kamera zde stojí u silnice. Měření začne až při 40 autech se zapnutou plnou fyzikou. Výchozí kvalita pro tuto zkoušku je vysoká. Měřicí nástroj nyní respektuje také kvalitu uvedenou v adrese.
- Každá zkouška trvá deset sekund a opakuje se třikrát. Časy jsou mediány ze tří hodnot P95, tedy doby, do níž se v každé jízdě vešlo 95 % vzorků. FPS jsou mediány průměrné snímkové frekvence. Čas GPU se měří přímo na grafickém čipu.

## Výchozí práce snímku

| Scéna | FPS | Fyzika | Logika | Příprava obrazu | GPU | Volání kreslení¹ |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Jízda, vysoká | 58,5 | 1,0 ms | 1,8 ms | 6,4 ms | 14,22 ms | 595 |
| Jízda, Ultra | 58,4 | 1,0 ms | 1,7 ms | 7,4 ms | 20,97 ms | 768 |
| Klatovská, vysoká | 59,8 | 2,5 ms | 0,9 ms | 8,2 ms | 14,42 ms | 1 089 |
| Klatovská, Ultra | 59,7 | 2,5 ms | 1,0 ms | 10,1 ms | 23,40 ms | 1 430 |
| Rozpočet | 60 | 4 ms | 2 ms | 6 ms | 12 ms | |

¹ Medián počtu volání v posledním snímku tří běhů. Všech 12 běhů mělo dost vzorků pro vyhodnocení. V každém z nich překročila příprava obrazu i GPU rozpočet, proto měřicí nástroj vrátil kód 1. Fyzika a logika se vešly do limitů. První průjezd na vysokou kvalitu měl nejdelší snímek 417 ms a ujel 95 m, první v Ultra 767 ms a 81 m. Zbývající průjezdy ujely 101 m a nejdelší snímky měly 67–83 ms. Příčina delší prodlevy při prvním průjezdu nebyla izolována.

## Start hry

Nástroj `tools/measure_startup.mjs` dostal dvakrát stejný výchozí adresář, aby ukázal rozptyl mezi dvěma spuštěními. Okno 960 × 600, místní server, spojení bez umělého omezení. Čas zahrnuje načtení a přechod do ovladatelné hry.

| Kvalita | Prázdná mezipaměť prohlížeče | Po opětovném načtení | Přeneseno za studena / při opakování |
| --- | ---: | ---: | ---: |
| Nízká | 6,13–6,32 s | 6,12 s | 42,2 / 10,5 MB |
| Vysoká | 8,75–9,99 s | 8,71–8,74 s | 54,7 / 17,3 MB |

## Který efekt prověřit jako první

V Ultra jsme na stejné verzi vystřídali běžné nastavení a adresu s `?ssr=0`, která vyřadí výpočet odrazů vody z obrazu. Nástroj `tools/measure_views_gpu.mjs` použil dva pevné pohledy z `tools/reference-views.json` v rozlišení 1 280 × 720, tři kola se střídáním pořadí, pokaždé 10 zahřívacích a 50 měřených snímků. Čísla jsou průměry tří mediánů.

| Pohled | Běžné Ultra | Bez výpočtu odrazů | Rozdíl |
| --- | ---: | ---: | ---: |
| [Náměstí Republiky ve dne](../E130/pred/namesti-den.jpg) | 12,45 ms | 9,63 ms | −22,6 % |
| [Wilsonův most nad řekou](../E130/pred/wilson.jpg) | 13,28 ms | 13,02 ms | −2,0 % |

Na náměstí tedy samotné vypnutí této cesty ušetřilo 2,82 ms GPU ve zkoušeném pohledu. V navazující části kroku 1 omezit výpočet odrazů na pohledy s vodou. Pro kontrolu zachovat odraz u Wilsonova mostu a vyzkoušet návrat efektu po otočení kamery k řece. Zbývají také paprsky, kontaktní stíny, mraky a aktualizace barev podle zadání.

Osm [výchozích snímků](../E130/pred/) pochází z `tools/reference_views.mjs`, s volbami Ultra a `--vzdy-jasno`. Místní podrobné záznamy jsou v `data-raw/E130/`. Zkoušky proběhly na jedné konfiguraci MacBooku. Telefon a další grafické čipy do této výchozí série nepatřily.

Místně prošlo všech 764 testů JavaScriptu, lint, kontrola formátu i produkční sestavení. Z 66 testů Pythonu prošlo 65, jeden se automaticky přeskočil kvůli chybějícímu zdrojovému archivu města. Volba kvality měřicího nástroje je ověřena třemi skutečnými běhy špičky na každé předvolbě.
