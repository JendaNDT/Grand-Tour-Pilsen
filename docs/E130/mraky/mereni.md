# E130 · Husté mraky při zatažené obloze

Srovnávací revize `2796c62`. Obě produkční verze běžely místně na MacBooku s Apple M4 a hardwarovým WebGPU (Metal) v Chromiu 159. Nastavení Ultra, bez adaptivní kvality, počasí `cloudy` (oblačnost 0,9), semínko 1729. Herní 15. červenec v 17:30.

## Pohledy ze 150 metrů

Okno 1 280 × 720, vrstva oblaků 320 × 180. Kamera v obou případech na [45, 150, 55]. První pohled míří na [135, 177, 30], druhý ve směru ke slunci. Pro porovnání vrstev se simulace zastavila v čase 0, historie oblaků se vyprázdnila a následovalo osm průchodů od stejného počátečního snímku. Světlý okraj ve druhém pohledu odpovídá výřezu 12 × 12 na [244, 120], hustý střed stejně velkému výřezu na [152, 120].

| Pohled | Práce GPU na vrstvu před | Po | Snímky |
| --- | ---: | ---: | --- |
| Nad městem k husté oblačnosti | 0,260 ms | 0,247 ms | [Před](husta-pred.jpg) · [Po](husta-po.jpg) |
| Proti slunci | 0,253 ms | 0,217 ms | [Před](slunce-pred.jpg) · [Po](slunce-po.jpg) |

Časové značky GPU podle `tools/measure_views_gpu.mjs` zde obklopily dávku 20 po sobě jdoucích vykreslení samotné vrstvy oblaků při pevné kameře. Každé ze tří střídavých kol obsahovalo šest zahřívacích a 30 měřených dávek. Tabulka uvádí průměr tří mediánů přepočtených na jedno vykreslení. Proti slunci byla všechna tři kola rychlejší (0,252–0,256 ms před a 0,216–0,220 ms po změně). Nad městem měla původní verze větší rozptyl (0,236–0,305 ms oproti 0,242–0,252 ms), takže z něj nelze vyvodit spolehlivé zrychlení.

Původní výpočet pokračoval až do desátého kroku. Nový výpočet po započtení barvy a krytí vrstvy skončí, jakmile zbývající propustnost klesne pod 0,01. Největší rozdíl krytí mezi původní a upravenou verzí byl v každém z obou obrazů oblačnosti 0,93 procentního bodu. Ve světlém okraji proti slunci se všechny hodnoty barvy i krytí shodovaly. Hustý střed měl průměrné krytí 99,95 % před a 99,35 % po úpravě.

## Jízda za oblačného odpoledne

Nástroj `tools/measure_map.mjs`, přepínače `--camera=car-behind --paced`, v adrese `?quality=ultra&weather=cloudy&date=2026-07-15&hour=17.5`. Tři desetisekundové průjezdy každé verze ve střídavém pořadí při rozlišení 1 920 × 1 080. Všech šest jízd ujelo 101 metrů.

| Celá hra | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Práce GPU, medián P95 | 15,53 ms | 15,47 ms |
| Rozmezí jednotlivých P95 GPU | 15,47–15,86 ms | 14,55–15,60 ms |
| Příprava obrazu, medián P95 | 7,6 ms | 7,6 ms |
| Průměrná frekvence, medián tří jízd | 58,5 FPS | 58,5 FPS |

Rozptyl měření celé hry převyšuje rozdíl mezi verzemi. Cíle 12 ms pro grafiku a 6 ms pro přípravu obrazu jízda dál překračuje. Fyzika a logika se v obou verzích vešly do rozpočtu.
