# E130 · Dopravní značky

Porovnání s revizí `191f947` na MacBooku s čipem Apple M4, Chromium 159, WebGPU přes Metal, 6. 12. 2026. Obě produkční sestavení používají stejná data i stejnou původní kresbu symbolů.

## Počet vykreslovacích volání

Všech 18 variant štítu včetně čísel rychlostních omezení se vejde do jedné textury. Každý symbol má původních 128 × 128 bodů a průhledný okraj kolem sebe. Každá dlaždice vykreslí všechny své štíty jedním voláním. Sloupky a světla semaforů mají vlastní dávky, jejich polohu i barvu lze měnit samostatně. Na Gerské bylo na jedné dlaždici 13 značek s osmi různými symboly. Nyní se všech třináct štítů připraví v jedné dávce.

Pevné pohledy v Ultra, 1 280 × 720, jasno, 17. listopadu 2026, semínko 1729. Volání pro štíty jsme počítali při jejich skutečném vykreslení. Celá scéna zahrnuje i další objekty a obrazové efekty.

| Pohled | Volání pro štíty před → po | Volání celé scény před → po | Trojúhelníky celé scény před → po |
| --- | ---: | ---: | ---: |
| Náměstí Republiky, referenční pohled | 16 → 4 | 747 → 736 | 1 204 873 → 1 205 073 |
| STOP na náměstí Republiky | 22 → 5 | 691 → 674 | 1 048 477 → 1 048 529 |
| Omezení na 30 km/h v sadech Pětatřicátníků | 15 → 4 | 325 → 314 | 710 897 → 710 903 |
| Dej přednost v jízdě v Dřevěné | 14 → 3 | 301 → 290 | 489 456 → 489 460 |
| Klatovská třída | 16 → 4 | 579 → 567 | 1 306 177 → 1 306 207 |
| Gerská | 9 → 3 | 317 → 311 | 476 911 → 476 947 |

Jedna větší skupina má společné prostorové meze. Do vykreslení proto občas vstoupí i štít, který dříve vyřadila samostatná kontrola jeho menší skupiny. V šesti měřených pohledech tak celkový počet trojúhelníků stoupl o 4 až 200 (nejvýše o 0,02 %). Rozměry samotných štítů i počet jejich trojúhelníků zůstaly stejné.

## Snímky ze stejných kamer

| Značka | Před | Po |
| --- | --- | --- |
| STOP na náměstí Republiky | [Před](stop-pred.jpg) | [Po](stop-po.jpg) |
| Omezení na 30 km/h v sadech Pětatřicátníků | [Před](rychlost-pred.jpg) | [Po](rychlost-po.jpg) |
| Dej přednost v jízdě v Dřevěné | [Před](prednost-pred.jpg) | [Po](prednost-po.jpg) |
| Zákaz vjezdu na Gerské | [Před](nejvice-pred.jpg) | [Po](nejvice-po.jpg) |

U rychlostního omezení jsme zvolili 15 hodin, aby číslice nezakryl odlesk slunce. Ostatní kamery mají 10 hodin. Snímky zachycují také průhledné okolí kruhu, trojúhelníku a osmiúhelníku.

Pro opakování pohledu slouží herní souřadnice v metrech.

| Pohled | Kamera x / y / z | Cíl x / y / z |
| --- | --- | --- |
| Náměstí Republiky | -32,00 / 7,00 / 108,00 | 1,00 / 25,00 / 4,00 |
| STOP | 77,12 / 1,09 / -36,53 | 77,83 / 1,51 / -39,24 |
| Omezení na 30 km/h | -291,97 / 4,35 / 67,65 | -290,49 / 4,77 / 70,03 |
| Dej přednost v jízdě | 66,45 / 0,96 / 35,32 | 63,66 / 1,38 / 35,00 |
| Klatovská | -354,43 / 11,52 / 250,39 | -357,48 / 11,94 / 265,07 |
| Gerská | -424,96 / 53,68 / -3836,07 | -422,86 / 54,10 / -3843,79 |

## Uvolnění dlaždice

Dlaždice vytváří sloupky a světla jen tehdy, když je skutečně obsahuje. Při odjezdu uvolní své instance štítů, sloupků i světel a vlastní geometrii s umístěním jednotlivých štítů v atlasu. Jiná dlaždice i právě odlomený štít mohou dále používat společnou texturu.

## Ranní špička na Klatovské

Desetisekundový scénář `tools/measure_map.mjs --rush --paced`, vysoká předvolba, 1 920 × 1 080, jasno, 9. listopadu v 7.30. V každém běhu bylo 40 fyzikálních aut, z toho 33 řízených provozem. Ve druhé dvojici byla první upravená verze. Po opačném výsledku prvních dvou dvojic jsme s odstupem zopakovali pořadí původní → upravená. Tabulka uvádí 95. percentil času přípravy obrazu a práce grafické karty.

| Dvojice | Příprava obrazu před → po | GPU před → po | Průměrná frekvence před → po |
| --- | ---: | ---: | ---: |
| 1 | 8,3 → 7,7 ms | 15,14 → 14,16 ms | 57,3 → 59,8 FPS |
| 2 | 8,4 → 10,1 ms | 15,53 → 16,32 ms | 59,8 → 59,8 FPS |
| 3 | 12,5 → 12,0 ms | 18,94 → 18,68 ms | 57,1 → 57,2 FPS |

Počet volání pro značky klesl opakovaně. Čas GPU i přípravy obrazu vyšel v první a třetí dvojici lépe a ve druhé hůře. Ve třetí dvojici se obě verze pohybovaly kolem 57 FPS. Při první jízdě v původní verzi trval nejdelší snímek 400 ms. Ve zbývajících pěti měřeních činilo maximum 50 ms. Ve druhé dvojici byla příprava obrazu delší o 1,7 ms (20 %). Příčinu tohoto rozdílu měření nerozlišilo. Zrychlení celé scény ve špičce se tedy nepotvrdilo. Rozpočty 6 ms na přípravu a 12 ms na GPU zůstaly překročené v obou verzích.

## Místní kontroly

Prošlo všech 773 testů JavaScriptu, lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení. Jedenáct cílených scénářů v Chromiu pokrylo mimo jiné čtyři grafické předvolby, registraci sloupků po návratu, poškození a opravu značky a semaforu i vykreslení úlomku. Další zkouška vykreslila všech osm referenčních pohledů. Prošlo všech patnáct základních scénářů.

Při vykreslení třicítky na sloupku a následně samostatného štítu ze stejného místa měl kontrolní obrázek 128 × 128 bodů shodný každý pixel. Zkouška obrazu i zkouška poškození a opravy prošly rovněž na softwarovém WebGPU.
