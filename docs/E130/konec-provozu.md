# E130 · Ukončení fyziky okolního provozu

Místní porovnání 6. 12. 2026 na MacBooku s M4 proti revizi `b7b660b`.

Při odchodu ze stránky hra nejprve provede dosavadní uložení rozehrané hry a ukončí herní smyčku. Správce okolního provozu odpojí svůj příjem kolizí a zruší fyzikální modely aut i zjednodušená kolizní těla pro vzdálenější auta a chodce. U plného modelu se tím odstraní i vazba kol na karoserii a obsluha každého kroku fyziky. Správce uvolní své dvě pracovní souřadnicové pomůcky a odstraní záznamy o vlastnictví těl.

Předání řízení převádí fyzikální model auta na hráče. Úklid provozu proto zasáhne jen těla, která správce v tu chvíli vlastní. Při zrušení samotného fyzikálního světa se jeho správci uklidí před zničením světa v Joltu. Opakované zavolání úklidu je bezpečné.

## Ověření při odchodu ze stránky

Místní Chromium s hardwarovým WebGPU přešlo z běžící hry na jinou stránku stejného původu. Po obsluze události `pagehide` jsme zaznamenali počet těl přímo z Joltu a zkontrolovali evidenci správce provozu. Každé sestavení jsme otevřeli postupně v nízké, vysoké a znovu nízké předvolbě.

V běžné startovní scéně bylo po 60 krocích simulace 1 165 fyzikálních těl. Správci provozu patřily dva plné modely a jedno zjednodušené tělo. Před úpravou zůstala tato tři těla při odchodu registrovaná. Po úpravě klesl celkový počet na 1 162 a evidence provozu byla prázdná.

V zátěžové scéně jsme na náměstí přidali 46 vozů a hráč převzal jeden z aktivních fyzikálních modelů. Před odchodem jsme ověřili totožnost převzatého modelu a po odchodu přítomnost hráčova těla v Joltu. Počty vyjadřují živá fyzikální těla v okamžiku odchodu. Paměť celého procesu prohlížeče v bajtech jsme neměřili.

| Předvolba | Plné modely a zjednodušená těla provozu | Těla provozu po odchodu před úpravou | Těla provozu po odchodu po úpravě |
| --- | ---: | ---: | ---: |
| Nízká, oba běhy | 10 + 36 | 46 | 0 |
| Vysoká | 40 + 6 | 46 | 0 |

Celkový počet těl po úpravě klesl z 92 na 46. Hráčův vůz zůstal v obou předvolbách registrovaný pod stejným fyzikálním modelem. V samostatném testu Joltu se předaný vůz po úklidu znovu rozjel. Oba pomocné objekty správce se uvolnily právě jednou i při dvojím zavolání úklidu.

## Místní kontroly

Prošlo všech 797 testů JavaScriptu a 26 vybraných scénářů v Chromiu s WebGPU. Skutečný odchod na jinou stránku zachoval poslední částku z rozehrané hry. Prošlo předání mezi kartami přes Web Locks i IndexedDB, návrat k uložené hře, první spuštění i potvrzené smazání postupu. Při trvalé chybě se okolní provoz uklidil už při zastavení simulace a po opětovném načtení zůstal k dispozici původní uložený postup. Prošly lint, kontrola formátu i produkční sestavení. Sestavení dál upozorňuje na balík JavaScriptu nad 900 kB.

## Běžná jízda

Při desetisekundové jízdě za jasna ve vysoké předvolbě obě verze ujely 103 m při 59,2 snímku/s s jedním snímkem přes 50 ms. Nástroj `tools/measure_map.mjs` s volbami `--camera=car-behind --paced --allocations` naměřil v obou verzích 0,7 ms P95 pro fyziku a 2 ms pro logiku. Příprava obrazu vyšla na 6,5 a 6,4 ms a práce GPU na 14,55 a 13,76 ms. Oba běhy přesáhly rozpočet přípravy obrazu a GPU. Přínos úpravy je doložen počtem odstraněných těl při ukončení hry.
