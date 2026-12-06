# E130 · Příprava minimapy

Místní porovnání 6. 12. 2026 na MacBooku s M4. Výchozí revize `c6be8c9`. Minimapa se překresluje při každé druhé aktualizaci herního rozhraní. Teď si až v tu chvíli načte aktuální trasu, sestaví značky a při chůzi nebo cestě MHD vyhledá zastávky do 240 metrů. Ostatní části rozhraní se aktualizují před rozhodnutím o překreslení.

## Shoda obsahu při změně cíle

V obou produkčních sestaveních jsme použili Chromium s hardwarovým WebGPU, nízkou předvolbu, stejné semínko simulace a jasné dopoledne. Každý režim dostal 60 aktualizací rozhraní v kroku 1/60 s. Při chůzi i jízdě autem jsme posouvali hráče, pak jsme využili nástup do tramvaje. V každém režimu jsme dvakrát zadali cíl. U každé vykreslené minimapy jsme porovnali kontrolní součet všech jejích pixelů, úplný seznam značek a body navigačních tras.

| Režim | Přípravy značek před → po | Hledání zastávek před → po | Překreslení v každé verzi |
| --- | ---: | ---: | ---: |
| Chůze | 60 → 30 | 60 → 30 | 30 |
| Auto | 60 → 30 | 0 → 0 | 30 |
| Tramvaj | 60 → 30 | 60 → 30 | 30 |

Všech 90 porovnání obrazu, značek i tras se shodovalo. Nová prohlížečová zkouška navíc počítá přípravy u každého snímku, sleduje skutečné překreslení plátna a ověřuje, že nový cíl se objeví při nejbližším překreslení. Na původní revizi zachytila za šest aktualizací šest příprav značek místo tří.

## Místní kontroly

Prošlo 787 testů JavaScriptu a 20 scénářů v Chromiu, včetně dotykové navigace na kole, přepočtu po odbočení, změny cíle, přechodu do auta a základní sady. Prošlo také produkční sestavení, lint, kontrola formátu a velikosti kódu.

## Deset sekund chůze

Nástroj `tools/measure_map.mjs` s volbami `--camera=foot-behind --paced` měřil chůzi ve vysoké předvolbě za jasna. Hráč v obou verzích ušel 24 metrů a v každém běhu trval jeden snímek přes 50 ms.

| Ukazatel | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Snímky/s | 58,7 | 58,6 |
| Fyzika P95 (ms) | 0,7 | 0,7 |
| Logika P95 (ms) | 2,0 | 1,9 |
| Příprava obrazu P95 (ms) | 5,6 | 5,5 |
| GPU P95 (ms) | 12,32 | 11,21 |

Po úpravě se měřené časy vešly do rozpočtů. Z jedné dvojice běhů nelze připsat rozdíl v čase GPU minimapě ani prokázat změnu celkové plynulosti.
