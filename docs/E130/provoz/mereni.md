# E130 · Vyhledávání okolních aut a MHD

Místní srovnání na MacBooku s M4 dne 6. 12. 2026. Výchozí verze je `e5cf5fc`. Pro hledání překážek při jízdě používáme čtvercové buňky o straně 32 metrů. Stejné vyhledávání využívají kontroly přednosti, obsazenosti výjezdu, jízdy MHD a reakce chodce na blízké auto.

## Pravidla jízdy

- Vybraná auta i články souprav procházejí původní kontrolou vzdálenosti, výšky a směru jízdy. Při shodě rozhoduje stejné pořadí vozidel jako před úpravou.
- Do kontroly výjezdu zasáhne i dlouhý článek, jehož střed leží v další buňce. Autobus vyjíždějící ze zastávky může dostat přednost i za obvyklou hranicí 30 metrů. U zahájeného odbočení vyhledáváme podle společné skupiny návěstidel, která může zasahovat k dalšímu vjezdu.
- Mřížka se vytvoří při prvním dotazu v kroku. Po výpočtu fyziky se pro další rozhodování použijí aktuální polohy. Přesun auta, zahájení odbočení, příjezd i odjezd se během průchodu promítnou do indexu. Krátké seznamy do sedmi účastníků projdeme přímo.
- `tools/measure_map.mjs --rush` počítá překážky skutečně prověřené při řízení auta. U původní hry vychází počet z úplných seznamů, které tehdy řidič procházel.

## Shoda simulace

V obou verzích jsme nechali běžet stejnou minutu provozu u Klatovské třídy (pondělí 9. 11. 2026 v 7.30, jasno, vysoká předvolba, semínko 1729). Po každých pěti sekundách jsme porovnali pořadí, stav a polohu aut, identitu a polohu viditelných spojů MHD i stav a polohu jednotlivých chodců. Pozice jsme zaznamenali na milimetry a rychlosti aut i MHD na tisíciny metru za sekundu. Všech dvanáct záznamů bylo shodných. Poslední záznam obsahoval 99 aut, 17 spojů a 25 chodců.

[Snímek před úpravou](klatovska-pred.jpg) · [Snímek po úpravě](klatovska-po.jpg)

## Výkon v ranní špičce

Čtyři desetisekundová měření ve vysoké předvolbě, s obrazem 1 920 × 1 080 a vypnutým adaptivním rozlišením. Postup opakování: nad produkčním náhledem spustit `node tools/measure_map.mjs http://localhost:4203/ --rush --paced`. Měření začíná až při 40 fyzikálních autech. Pořadí běhů bylo před, po, po, před.

| Běh | Prověřené překážky na dotaz | Čas na dotaz | Snímky/s | Logika P95 | Fyzika P95 za snímek | Příprava obrazu P95 | GPU P95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Před 1 | 121,96 | 5,50 µs | 59,8 | 1,3 ms | 4,1 ms | 10,6 ms | 16,91 ms |
| Po 1 | 7,00 | 3,55 µs | 59,4 | 1,4 ms | 4,4 ms | 11,6 ms | 17,17 ms |
| Po 2 | 6,88 | 4,11 µs | 57,8 | 1,4 ms | 4,8 ms | 12,2 ms | 18,87 ms |
| Před 2 | 122,01 | 6,10 µs | 55,6 | 1,6 ms | 8,8 ms | 12,1 ms | 19,73 ms |

Během jednoho měření řidiči položili 42–44 tisíc dotazů na překážku před autem. Počet prověřených překážek na dotaz klesl v obou dvojicích přibližně o 94 % a čas samotného dotazu o 33–35 %. Časování dotazu zahrnuje i sestavení mřížky, pokud je vyvolal tento dotaz. Ve všech bězích bylo nejvýše 40 fyzikálních aut, z toho 33 až 35 řízených provozem.

Snímková frekvence v první dvojici mírně klesla a ve druhé vzrostla. Čas GPU rostl i při návratu k původní verzi, příčina kolísání nebyla určena. Logika hry se po úpravě vešla do 2 ms. Fyzika, příprava obrazu a GPU v těchto bězích překročily své rozpočty.

## Zkoušky

Místně prošlo všech 780 testů JavaScriptu včetně pěti nových srovnání s úplným seznamem. Nástroje Pythonu prošly 65 testy, jeden se přeskočil kvůli nepřiloženému úplnému archivu. Prošly také lint, formát, kontrola velikosti kódu a produkční sestavení.

V Chromiu s hardwarovým WebGPU prošlo všech 25 vybraných scénářů včetně celé základní sady, původního minutového otisku, dotykového ovládání, protisměrného odbočení, kolony u kolejí a výjezdu obsazeného jiným vozem. Dále se ověřilo brzdění tramvaje, reakce na vybočení zádě trolejbusu a skutečná jízda na lince 49.
