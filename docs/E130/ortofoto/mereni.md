# E130 · Letecké snímky při přeletu

Místní měření 6. 12. 2026 na MacBooku s M4. Výchozí revize byla `2502af5`. Při čtení barev pro masku zeleně se používá jedna pracovní plocha. Čtení každého snímku se dokončí synchronně. I průhledné body přepíší předchozí obraz. Samostatná pole přečtených barev a vypočtené masky mají stejnou životnost jako dříve.

Při dodatečném vykreslení povrchu ulice se dlaždice znovu podívá do mezipaměti snímků. Pokud už blok chybí, nakreslí se základní povrch. Je-li dostupná jiná verze snímku, použije se i pro aktualizaci masky zeleně.

## Pět pohledů nad Plzní

Hra postupně načetla okolí náměstí Republiky, Rondelu, Lochotína, Boleváku a znovu náměstí. Vysoká předvolba, jasno, 17. 11. v 10 hodin, obraz 1 280 × 720. V každém pohledu jsme počkali na dostavění okolí. Pak jsme spočítali kontrolní součet všech bajtů každé načtené masky zeleně a spočítali dlaždice s leteckým snímkem.

| Místo | Bloky s maskou v obou verzích | Dlaždice se snímkem v obou verzích |
| --- | ---: | ---: |
| Náměstí Republiky | 15 | 149 |
| Rondel | 15 | 149 |
| Lochotín | 15 | 149 |
| Bolevák | 17 | 149 |
| Návrat na náměstí | 15 | 149 |

Klíče bloků i kontrolní součty všech masek se v každém místě shodovaly. Po spuštění počítadla v připravené hře jsme v původní verzi zachytili 33 čtení na 33 různých plochách. Po úpravě proběhlo 32 čtení na jediné ploše. Obě verze skutečně pracovaly s bloky o rozměru 512 × 512 bodů (2 m na bod). V žádném místě neselhalo načtení bloku. [Pohled u Boleváku před úpravou](bolevak-pred.jpg) · [Po úpravě](bolevak-po.jpg)

## Minutový let

Vycházeli jsme z nástroje `tools/measure_map.mjs` s volbami `--center-flight --work --paced --allocations`. V místní měřicí kopii jsme vybrali pouze let, prodloužili měřené okno z 10 na 60 sekund a počítali během něj přečtené bloky. Start nad centrem Plzně, kurz na východ, vysoká předvolba, jasno, 1 920 × 1 080. Grafickou kvalitu hra během letu neměnila. Čtyři běhy následovaly po sobě ve vypsaném pořadí.

| Běh | Dráha (m) | Čtení bloků | Snímky/s | Snímky nad 50 ms | Úklid paměti celkem (ms) | Nejdelší pauza úklidu (ms) | Příprava P95 (ms) | GPU P95 (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Před 1 | 3856 | 19 | 57,8 | 8 | 137,40 | 7,01 | 6,2 | 14,61 |
| Po 1 | 3853 | 19 | 59,1 | 6 | 141,37 | 6,64 | 6,1 | 13,04 |
| Po 2 | 3853 | 19 | 59,1 | 5 | 151,00 | 8,75 | 6,2 | 14,35 |
| Před 2 | 3853 | 19 | 59,2 | 7 | 146,38 | 7,82 | 6,1 | 14,22 |

Každý let prošel 16 dlaždicemi a za měřenou minutu přečetl 19 nových bloků. Snímků delších než 50 ms po úpravě ubylo v obou dvojicích. Nejdelší pauza úklidu paměti ale v první dvojici klesla a ve druhé vzrostla o 0,93 ms (12 %). Součet pauz byl v obou upravených bězích mírně vyšší. Kratší pauzy proto nelze připsat sdílení plochy. Dříve pozorovaná pauza 18,6 ms se v žádném ze čtyř běhů neopakovala. Logika a fyzika splnily rozpočty, příprava obrazu a GPU je překročily.

## Místní kontroly

Prošlo 784 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. V Chromiu s hardwarovým WebGPU prošlo 25 základních a cílených scénářů. Ověřili jsme i nedostupný blok, pozdní příchod snímků a návrat po odjezdu během stahování ulice. Na softwarovém WebGPU prošly tři scénáře včetně vypnutí a opětovného zapnutí snímků.

Obě nové zkoušky na původní verzi selhaly. Při čtení tří zkušebních snímků použila tři plochy. Při překreslení ulice po uvolnění bloku prohlížeč vyvolal `InvalidStateError`. Po úpravě se používá jedna plocha i při změně rozměrů, průhledné body zůstávají průhledné a překreslení ulice dokončí nahrání textury. Po obnovení načítání se na tutéž dlaždici vrátí platný snímek.
