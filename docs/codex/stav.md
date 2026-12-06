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

Na náměstí tedy samotné vypnutí této cesty ušetřilo 2,82 ms GPU ve zkoušeném pohledu. Podle tohoto měření se jako první v kroku 1 řešily odrazy vody.

Osm [výchozích snímků](../E130/pred/) pochází z `tools/reference_views.mjs`, s volbami Ultra a `--vzdy-jasno`. Místní podrobné záznamy jsou v `data-raw/E130/`. Zkoušky proběhly na jedné konfiguraci MacBooku. Telefon a další grafické čipy do této výchozí série nepatřily.

Místně prošlo všech 764 testů JavaScriptu, lint, kontrola formátu i produkční sestavení. Z 66 testů Pythonu prošlo 65, jeden se automaticky přeskočil kvůli chybějícímu zdrojovému archivu města. Volba kvality měřicího nástroje je ověřena třemi skutečnými běhy špičky na každé předvolbě.

## Krok 1 · Odrazy vody v Ultra

Při ověření původní verze jsme u Wilsonova mostu přečetli masku vody i výsledek odrazů přímo z grafické karty. Maska zahrnula 342 464 pixelů hladiny při rozlišení 1 280 × 720, ale výstupní textura odrazů byla černá. Původní uzel SSR v three.js 0.187 při vytváření shaderu převáděl nezadanou drsnost na číslo a hlásil chybu. Dosavadní test uměl ověřit jen masku.

Nový výpočet při skládání obrazu vyšle paprsek pouze z pixelu s viditelnou vodou. Hloubku, normály i barvu čte ze stejného snímku. Tím odpadl samostatný průchod přes obraz a samostatná textura odrazů. Dosah je 85 m. Zůstává možnost vypnutí pomocí `?ssr=0`. Nízká, střední a vysoká předvolba tento výpočet nezapínají.

Na stejném MacBooku a s původním produkčním sestavením na druhém místním portu se zopakovala tři kola pevných pohledů v Ultra. Časy GPU jsou průměry tří mediánů podle stejného postupu jako při výchozím měření.

| Pohled | Před úpravou | S opravou | Změna |
| --- | ---: | ---: | ---: |
| Náměstí Republiky | 12,56 ms | 9,68 ms | −23,0 % |
| Wilsonův most | 14,11 ms | 11,97 ms | −15,2 % |

U mostu byl první původní běh pomalejší (16,25 ms), další dva vyšly 12,98 a 13,11 ms. Všechna tři měření po úpravě byla rychlejší (11,86–12,12 ms). Srovnání zahrnuje i opravu chybějících odrazů ve výchozí verzi.

| Ultra, medián P95 ze tří desetisekundových běhů | Příprava obrazu před → po | GPU před → po | FPS před → po |
| --- | ---: | ---: | ---: |
| Jízda autem | 7,4 → 7,1 ms | 20,97 → 14,61 ms | 58,4 → 58,4 |
| Ranní Klatovská, 40 fyzikálních aut | 10,1 → 9,3 ms | 23,40 → 16,06 ms | 59,7 → 59,7 |

Trasy, omezení obnovování displeje, počasí a výchozí podmínky odpovídají výchozímu měření nahoře. Přínos se projevil v době grafické práce. Obě zkoušky dál překračují rozpočet 12 ms GPU a 6 ms přípravy obrazu. V těchto dvou scénách byly fyzika a logika po úpravě v limitu.

| Srovnání v Ultra | Před úpravou | Po úpravě |
| --- | --- | --- |
| Náměstí Republiky | [Původní náměstí](../E130/pred/namesti-den.jpg) | [Náměstí po úpravě](../E130/odrazy/namesti-den.jpg) |
| Wilsonův most | [Původní hladina](../E130/pred/wilson.jpg) | [Hladina s odrazem mostu](../E130/odrazy/wilson.jpg) |

Po odrazech vody pokračuje krok 1 slunečními paprsky.

Místně prošlo všech 764 testů JavaScriptu, lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo 13 cílených scénářů (včetně čtyř předvoleb, osmi referenčních pohledů a fotorežimu) i všech 15 základních scénářů. Nová zkouška odrazů prošla také na softwarovém WebGPU. Porovná přímo vstupní a výstupní obraz při dvojím otočení od oblohy k řece. V prvním snímku po každém otočení musí najít skutečné odrazy na hladině, na suchých pixelech hlídá shodu obrazu a ověří vypnutí pomocí `?ssr=0`.

## Krok 1 · Sluneční paprsky

Srovnávací verze je `d64ec0a`. Maska paprsků vzorkuje hloubku 16× na poloviční šířce i výšce (640 × 360 pro obraz 1 280 × 720). Hranici mezi oblohou a střechou nebo stromem určuje hloubka v plném rozlišení. Hra přidává světlo před časovým vyhlazením a při vypnutí v nastavení obnoví jeho historii. Při nulové síle se maska nepřepočítává. Nízká kvalita a adresa s `?paprsky=0` masku nevytvářejí.

Na Apple M4 v Chromiu 159 jsme v Ultra zopakovali tři kola střídavých měření nástrojem `tools/measure_views_gpu.mjs`, 10 zahřívacích a 50 měřených snímků na pohled. Jasno, herní 15. 7. ve 20:12, náměstí Republiky, kamera [45, 5, 55]. Při pohledu k bodu [−45, 17,65, 13] byla síla paprsků 0,44. Průměr tří mediánů GPU klesl z 10,66 na 9,85 ms (−7,6 %). Při pohledu opačným směrem byla síla nula a časy vyšly 11,71 a 11,69 ms. Čísla platí pro celou scénu.

Kontrolní jízda na 101 m (1 920 × 1 080, Ultra, kamera za autem, 17. 11. v 11:30, jasno) měla paprsky aktivní v přibližně 90 % snímků. Ve třech střídavých desetisekundových bězích každé verze byl medián P95 GPU 14,61 → 14,81 ms a přípravy obrazu 7,3 → 7,5 ms, průměrná frekvence 58,4 → 58,5 FPS. Cíl 12 ms GPU jízda nadále překračuje. Rozmezí jednotlivých P95 GPU se překrývají (13,50–16,06 ms před a 14,68–15,66 ms po úpravě).

Ve Smetanových sadech se kamera během 45 snímků posunula o pět metrů s plynulou změnou směru, bez obnovení historie při pohybu. Slunce bylo mezi korunami stromů a paprsky zůstaly viditelné i na hranách siluet. [Náměstí před](../E130/paprsky/namesti-pred.jpg) · [Náměstí po](../E130/paprsky/namesti-po.jpg) · [Sady při pohybu před](../E130/paprsky/sady-pred.jpg) · [Sady při pohybu po](../E130/paprsky/sady-po.jpg)

Prošlo 764 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu prošlo 22 cílených a všech 15 základních scénářů. Dvě zkoušky paprsků prošly i na softwarovém WebGPU. Nový test kontroluje skutečný příspěvek světla před vyhlazením, otočení, změnu velikosti okna a vypnutí. Zkouška odrazů má vypnuté paprsky, aby porovnávala výhradně světlo odražené z hladiny.

Další částí kroku 1 jsou kontaktní stíny. Následují mraky a aktualizace barev.
