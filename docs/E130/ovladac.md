# E130 · Čtení páček herního ovladače

Místní porovnání s revizí `930a14e` na MacBooku s M4, 6. 12. 2026. Hra přepočte levou páčku do dvou pracovních souřadnic, převezme jejich hodnoty a stejné místo použije pro pravou páčku. Každý připojený ovladač má pro svůj načtený stav vlastní záznam. Pokud se na stejném indexu objeví zařízení s jiným identifikátorem, dostane nový záznam.

## Porovnání dvou ovladačů

Původní i nové čtení dostalo stejnou řadu 7 200 vstupů se dvěma simulovanými standardními ovladači, v krocích 1/60 s. Zařízení se střídala v řízení. Měnily se směry obou páček, spoušť, potvrzovací tlačítko a směrový kříž. Zkouška zahrnovala hranici mrtvé zóny, neplatnou souřadnici i změny mezi jízdou, chůzí a nabídkou. Po každém čtení jsme porovnali všech devět hodnot veřejného výstupu a index aktivního zařízení.

| Ukazatel | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Různá pole vrácená při výpočtu souřadnic páček | 28 800 | 1 |
| Různé pracovní záznamy načteného stavu zařízení | 14 400 | 2 |
| Čtení s pohybem na obou páčkách zároveň | 5 647 | 5 647 |

Výstupy se shodovaly ve všech 7 200 případech. Počty polí a záznamů vycházejí z identity skutečně použitých objektů v obou verzích. Hra dál předává volajícímu samostatný výsledek aktivního vstupu. Nové testy hlídají nezávislost uloženého výsledku, oddělení obou ovladačů a vynulování obou souřadnic při návratu páčky do středu.

## Místní kontroly

Prošlo všech 790 testů JavaScriptu a 28 scénářů v Chromiu, včetně řízení, pohybu kamery, odpojení při sešlápnutém plynu, střídání dotyku a ovladače a návratu z pauzy. Prošly také lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení. Vstupy ovladačů byly simulované.

## Deset sekund jízdy s ovladačem

Místní kopie nástroje `tools/measure_map.mjs` použila `--camera=car-behind --paced --allocations`, vysokou předvolbu a jasno. Do rozhraní prohlížeče jsme připojili dva simulované ovladače. První přidával plyn pravou spouští a obě jeho páčky byly v mrtvé zóně. Druhý byl v klidu. Po přípravě trasy byl ladicí vstup vypnutý a vůz řídil první ovladač.

| Ukazatel | Před úpravou | Po úpravě |
| --- | ---: | ---: |
| Počet čtení ovladačů | 592 | 592 |
| Ujetá dráha | 103 m | 103 m |
| Snímky/s | 59,1 | 59,1 |
| Snímky přes 50 ms | 1 | 1 |
| Fyzika / logika P95 (ms) | 0,7 / 2,0 | 0,7 / 2,0 |
| Příprava obrazu / GPU P95 (ms) | 6,7 / 13,17 | 6,3 / 13,17 |
| Nejdelší pauza úklidu paměti (ms) | 1,89 | 1,41 |

V obou jízdách vyšla stejná snímková frekvence. Jedna dvojice běhů nestačí k určení příčiny rozdílu v nejdelší pauze. Příprava obrazu a GPU v obou případech přesáhly rozpočet 6 a 12 ms.
