# E130 · Barevné ladění, obrazové efekty a mraky

[Výchozí měření](vychozi-mereni.md) · [Zadání etapy](../codex/E130.md)

## Odrazy vody v Ultra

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

Podmínky odpovídají výchozímu měření. Přínos se projevil v době grafické práce. Obě zkoušky dál překračují rozpočet 12 ms GPU a 6 ms přípravy obrazu. V těchto dvou scénách byly fyzika a logika po úpravě v limitu.

| Srovnání v Ultra | Před úpravou | Po úpravě |
| --- | --- | --- |
| Náměstí Republiky | [Původní náměstí](pred/namesti-den.jpg) | [Náměstí po úpravě](odrazy/namesti-den.jpg) |
| Wilsonův most | [Původní hladina](pred/wilson.jpg) | [Hladina s odrazem mostu](odrazy/wilson.jpg) |

Místně prošlo všech 764 testů JavaScriptu, lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo 13 cílených scénářů (včetně čtyř předvoleb, osmi referenčních pohledů a fotorežimu) i všech 15 základních scénářů. Nová zkouška odrazů prošla také na softwarovém WebGPU. Porovná přímo vstupní a výstupní obraz při dvojím otočení od oblohy k řece. V prvním snímku po každém otočení musí najít skutečné odrazy na hladině, na suchých pixelech hlídá shodu obrazu a ověří vypnutí pomocí `?ssr=0`.

## Sluneční paprsky

Srovnávací verze je `d64ec0a`. Maska paprsků vzorkuje hloubku 16× na poloviční šířce i výšce (640 × 360 pro obraz 1 280 × 720). Hranici mezi oblohou a střechou nebo stromem určuje hloubka v plném rozlišení. Hra přidává světlo před časovým vyhlazením a při vypnutí v nastavení obnoví jeho historii. Při nulové síle se maska nepřepočítává. Nízká kvalita a adresa s `?paprsky=0` masku nevytvářejí.

Na Apple M4 v Chromiu 159 jsme v Ultra zopakovali tři kola střídavých měření nástrojem `tools/measure_views_gpu.mjs`, 10 zahřívacích a 50 měřených snímků na pohled. Jasno, herní 15. 7. ve 20:12, náměstí Republiky, kamera [45, 5, 55]. Při pohledu k bodu [−45, 17,65, 13] byla síla paprsků 0,44. Průměr tří mediánů GPU klesl z 10,66 na 9,85 ms (−7,6 %). Při pohledu opačným směrem byla síla nula a časy vyšly 11,71 a 11,69 ms. Čísla platí pro celou scénu.

Kontrolní jízda na 101 m (1 920 × 1 080, Ultra, kamera za autem, 17. 11. v 11:30, jasno) měla paprsky aktivní v přibližně 90 % snímků. Ve třech střídavých desetisekundových bězích každé verze byl medián P95 GPU 14,61 → 14,81 ms a přípravy obrazu 7,3 → 7,5 ms, průměrná frekvence 58,4 → 58,5 FPS. Cíl 12 ms GPU jízda nadále překračuje. Rozmezí jednotlivých P95 GPU se překrývají (13,50–16,06 ms před a 14,68–15,66 ms po úpravě).

Ve Smetanových sadech se kamera během 45 snímků posunula o pět metrů s plynulou změnou směru, bez obnovení historie při pohybu. Slunce bylo mezi korunami stromů a paprsky zůstaly viditelné i na hranách siluet. [Náměstí před](paprsky/namesti-pred.jpg) · [Náměstí po](paprsky/namesti-po.jpg) · [Sady při pohybu před](paprsky/sady-pred.jpg) · [Sady při pohybu po](paprsky/sady-po.jpg)

Prošlo 764 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu prošlo 22 cílených a všech 15 základních scénářů. Dvě zkoušky paprsků prošly i na softwarovém WebGPU. Nový test kontroluje skutečný příspěvek světla před vyhlazením, otočení, změnu velikosti okna a vypnutí. Zkouška odrazů má vypnuté paprsky, aby porovnávala výhradně světlo odražené z hladiny.

## Kontaktní stíny

Původní verze pro srovnání je `4f2e412`. Směr ke slunci teď hra převede do souřadnic obrazu jednou za snímek. Osm krátkých kroků pracuje přímo s hloubkou. Když paprsek opustí obraz nebo stín dosáhne plné síly, další vzorky se vynechají. Plné rozlišení zůstalo kvůli tenkým hranám obrubníků a pneumatik.

| Pohled v Ultra (1 280 × 720) | GPU před | GPU po | Snímky |
| --- | ---: | ---: | --- |
| Kola zaparkované Fabie, 15:00 | 12,60 ms | 12,56 ms | [Před](kontakty/kola-pred.jpg) · [Po](kontakty/kola-po.jpg) |
| Obrubník ve Veleslavínově, 10:00 | 12,23 ms | 12,26 ms | [Před](kontakty/obrubnik-pred.jpg) · [Po](kontakty/obrubnik-po.jpg) |

Jasno, herní 15. 7., stejné GPU a měřicí nástroj jako u paprsků. Kamera u auta [−52, 1,52, 112,3] míří na [−49,25, 0,93, 115,7]. Pro chodník byl použit pohled `veleslavinova-zeme` z `tools/sidewalk-views.json`. Rozdíly mezi průměry tří mediánů jsou pod 0,4 % a v mezích kolísání. V těchto dvou pohledech se zrychlení celé scény neprokázalo.

Kontrolní jízda na 101 m v Ultra (1 920 × 1 080, kamera za autem, jasno, 17. 11. v 11:30) měla při třech střídavých bězích každé verze medián P95 GPU 14,75 → 14,29 ms. Rozmezí jednotlivých jízd se překrývají (14,16–15,14 ms před a 13,83–15,20 ms po změně). Příprava obrazu vyšla 7,3 → 7,2 ms, frekvence 58,5 FPS v obou verzích. Rozpočty 12 ms GPU a 6 ms přípravy obrazu zůstávají překročené.

Na vysoké kvalitě při 640 × 360 jsme izolovali příspěvek kontaktních stínů do obrazu před časovým vyhlazením. V obou verzích ztmavlo ve výřezu u kola 2 734 pixelů a kolem obrubníku 1 533 pixelů. Po vypnutí efektu v nastavení byl počet u obrubníku v obou verzích nula. Stejné pohledy hlídá nový prohlížečový test. Jednotkový test porovnává všech osm kroků proti plné projekci také při posunutém výřezu kamery.

Místně prošlo všech 765 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo 24 cílených scénářů a všech 15 základních. Nová zkouška stínů prošla také na softwarovém WebGPU.

## Husté mraky

Při propustnosti pod 1 % končí výpočet oblačnosti po započtení poslední vrstvy. V pohledu proti slunci klesla na M4 doba vykreslení samotných mraků z 0,253 na 0,217 ms. Ve dvou záběrech se krytí změnilo nejvýše o 0,93 procentního bodu. Na měřeném světlém okraji zůstaly barva i krytí shodné. [Snímky, podmínky a podrobné měření](mraky/mereni.md)

Při 101m jízdě v zataženém počasí vyšel ve třech střídavých bězích každé verze medián P95 GPU 15,53 → 15,47 ms. Průměrná frekvence zůstala 58,5 FPS. Cíle 12 ms GPU a 6 ms přípravy obrazu při jízdě zůstávají otevřené.

Místně prošlo všech 765 testů JavaScriptu, lint, kontrola formátu i velikosti kódu a produkční sestavení. V Chromiu prošlo 14 cílených a všech 15 základních scénářů. Nová zkouška čte z vrstvy oblaků jas a krytí ve středu i na okraji mraku proti slunci. Prošla na hardwarovém i softwarovém WebGPU.

## Barevná tabulka při svítání a západu

Srovnávací revize `68a2c96`. Při každém překreslení hra kontroluje poměr barev dne, soumraku a noci. Nově směs přepočítá a pošle na grafickou kartu, až se některá váha od posledního přepočtu změní alespoň o 1/128. Čistou předvolbu použije hned i těsně před koncem přechodu. V dodávaných tabulkách se stejný barevný kanál mezi předvolbami liší nejvýše o 16 z 255. Zvolený práh omezuje odchylku způsobenou odložením výpočtu před zaokrouhlením na osminu barevného stupně.

Měření obou produkčních verzí na Apple M4 v Chromiu 159, WebGPU přes Metal, jasno, 19. 10. 2026. Herní hodiny jsme pro každý úsek posouvali o 0,4 s, což odpovídá obvyklé prodlevě mezi aktualizacemi prostředí. Po každé změně jsme zavolali herní přepočet barev a z verze textury odečetli počet obnov. Každou celou minutu jsme porovnali celou tabulku s přesnou směsí pro aktuální výšku slunce. Snímky v Ultra (1 280 × 720) zachycují původní referenční kamery na náměstí Republiky a u Wilsonova mostu po postupné změně času v poslední minutě před pořízením snímku.

| Úsek herního času | Přepočty před | Přepočty po | Snímky |
| --- | ---: | ---: | --- |
| Svítání 6:00–10:00 | 22 153 | 254 | Náměstí Republiky v 7:48 · [před](barvy/svitani-pred.jpg) · [po](barvy/svitani-po.jpg) |
| Západ 16:00–20:00 | 22 125 | 254 | Wilsonův most v 17:51 · [před](barvy/zapad-pred.jpg) · [po](barvy/zapad-po.jpg) |

V každém úseku proběhlo 36 000 kontrol a počet přepočtů klesl o 98,9 %. V minutových kontrolách se žádná položka nové tabulky nelišila od přesné hodnoty o více než jeden stupeň z 255. Také mezi každými dvěma po sobě jdoucími přepočty změnila kterákoli položka hodnotu nejvýše o jeden stupeň.

Tři desetisekundové jízdy každé verze v Ultra, 1 920 × 1 080, kamera za autem, 18:45. Nástroj `tools/measure_map.mjs` s volbami `--camera=car-behind --paced` byl místně doplněn o odečet verze barevné textury před jízdou a po ní. Počet přepočtů během jízd klesl z 21, 24 a 24 na nulu ve všech třech jízdách. Medián průměrné frekvence byl v obou případech 58,5 FPS, medián P95 přípravy obrazu 5,3 ms. Medián P95 GPU vyšel 14,81 → 14,42 ms. Rozmezí GPU se překrývají (14,16–14,94 ms před a 13,24–14,48 ms po). Cíl 12 ms zůstává otevřený. První původní jízda s jedním 817ms snímkem ujela jen 80 m, ostatních pět ujelo 101 m. Tyto výsledky nedokládají zrychlení jízdy jako celku.

Místně prošlo všech 766 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo 19 cílených scénářů (včetně čtyř předvoleb, fotorežimu a náhradního zobrazení při poškozené barevné tabulce) a všech 15 základních. Nová zkouška v nízké kvalitě porovnává přímo data používaná při vykreslování s přesnou směsí při malých změnách i po skoku do poledne a půlnoci. Prošla na hardwarovém i softwarovém WebGPU.
