# E130 · Výkon vykreslení a rychlost startu

Etapa E130 pokračuje podle [zadání](E130.md). Výchozí hra je `721f1fe` po sloučení E128 a E129. Měření na MacBooku 5. 12. 2026 proběhlo nad produkčním sestavením.

## Výchozí měření

Revize `9a250af` obsahuje [výchozí měření na MacBooku, postup opakování a snímky](../E130/vychozi-mereni.md). Při jízdě v Ultra vyšlo P95 práce GPU 20,97 ms a přípravy obrazu 7,4 ms. V ranní špičce na Klatovské se 40 fyzikálními auty to bylo 23,40 a 10,1 ms. Rozpočty jsou 12 ms pro GPU a 6 ms pro přípravu. Z jednotlivých efektů vyšly jako první na řadu odrazy vody.

## Krok 1 · Obrazové efekty a mraky

Odrazy vody se v Ultra počítají jen v pixelech hladiny, paprsky v polovičním rozlišení. Kontaktní stíny zůstávají v plném rozlišení s levnějším vzorkováním. Výpočet uvnitř mraku končí pod 1 % propustnosti. Barevná tabulka při změnách denní doby sleduje změnu od posledního přepočtu.

[Podrobná měření, omezení a snímky všech částí kroku 1](../E130/krok-1.md)

Při svítání i západu klesl počet přepočtů z více než 22 tisíc na 254. Největší rozdíl barvy činil jeden stupeň z 255. Jízda za soumraku zůstala na 58,5 FPS, GPU překračuje 12 ms. Krok 1 je dokončený.

## Krok 2 · Detail terénu

Na hranici dvou přírodních povrchů se ve vysoké a Ultra předvolbě čte natočený vzorek barvy a normály pouze u převládajícího povrchu. Při výměně pořadí jeho podíl plynule mizí. Oba atlasy přírodního terénu používají nejvýše osminásobné filtrování při pohledu zešikma. Omezení platí také po přepnutí předvolby.

Ve čtyřech pevných pohledech včetně lesního svahu kolísal rozdíl času GPU od −1,4 % do +0,7 %. Samotný terén vyšel na 0,901 → 0,897 ms. Medián pěti jízd klesl z 58,4 na 54,2 FPS. Obě verze během zkoušky zpomalily a příčina kolísání zůstává otevřená. [Měření, kontroly a snímky terénu](../E130/teren/mereni.md)

## Krok 2 · Tráva

Nízké, běžné a vysoké trsy mají vlastní geometrii. Ve třech pohledech v Ultra zůstaly počty a rozmístění trsů stejné. Počet trojúhelníků porostu klesl o 63,5–64,3 %. Při zastavené kameře klesl přenos dat trávy z 1 460 200 bajtů za snímek na nulu. Na louce u Klabavy potřeboval přechod přes hranici 16m buňky a další dvě aktualizace dohromady 156 800 bajtů oproti původním 4 380 600. Čas GPU pro celý pevný pohled na louku klesl z 5,05 na 3,44 ms. [Měření a snímky trávy](../E130/trava/mereni.md)

Ve dvou dvojicích jízd v Ultra zůstalo 58,5 FPS. Po úpravě činilo P95 času GPU 14,02–14,68 ms a přípravy 6,9–7,0 ms, obě hodnoty dál převyšují rozpočet. Místně prošlo všech 771 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu prošlo sedm cílených a všech patnáct základních scénářů. Tři zkoušky trávy prošly také na softwarovém WebGPU.

## Krok 2 · Atlas dopravních značek

Všechny štíty v jedné dlaždici se vykreslí jedním voláním, včetně různých rychlostních omezení. Odlomený štít používá stejný symbol. Při odjezdu se uvolní data štítů, sloupků i světel dané dlaždice. Počet skutečných volání pro štíty na náměstí Republiky i na Klatovské klesl ze 16 na 4. V šesti pevných pohledech přibylo vinou společných prostorových mezí nejvýše 0,02 % trojúhelníků celé scény. Ve třech dvojicích měření ranní špičky čas přípravy i GPU dvakrát klesl a jednou vzrostl. V poslední dvojici bylo 57,1 → 57,2 FPS. [Měření a snímky značek](../E130/znacky/mereni.md)

Místně prošlo všech 773 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu prošlo jedenáct cílených scénářů, osm referenčních pohledů a patnáct základních scénářů. Dvě kontroly značek prošly i na softwarovém WebGPU.

## Krok 2 · Stromy

Blízké modely opadavých stromů, keřů a ovocných stromů používají test průhlednosti jen od prosince do února. Kresba listoví a kůry se počítá pouze tam, kde ji ovlivní příslušný druh povrchu, vzdálenost a nastavení efektů. Při stavbě vzdálených stromů odpadá kopírování geometrie čtyřúhelníku. V obou obdobích se shodují počty vykreslených trojúhelníků a volání ve stejných pohledech v Lochotínském parku a nad sídlištěm. [Měření a snímky stromů](../E130/stromy/mereni.md)

V letním parku se samotné blízké stromy na M4 vykreslily za 0,328 místo 0,389 ms (−15,8 %). Při jízdě městem zůstalo 58,5 FPS. Počáteční nárůst času celého zimního pohledu z vrtulníku o 11,2 % se při střídání obou načtených verzí nepotvrdil (+0,1 %). Místně prošlo všech 775 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu prošlo osm cílených a všech patnáct základních scénářů. Ověření opadu a návratu listí prošlo také na softwarovém WebGPU.

## Krok 2 · Pouliční lampy

Na náměstí Republiky se u 4 504 lamp ve 128 načtených dlaždicích snížil počet přepočtů polohy pevných skupin a modelů z 256 na nulu za snímek. Výsledek platí pro den i noc. Po nárazu autem sloup zmizí i se světlem, po návratu zůstane poškozený a ve čtyři ráno se opraví. [Měření a snímky lamp](../E130/lampy/mereni.md)

Při noční jízdě se příprava vešla do 6 ms v každém běhu, čas GPU kolísal nad 12 ms. V pevném nočním pohledu vyšlo GPU 6,20 → 6,27 ms. Prošlo všech 775 testů JavaScriptu, lint, formát, kontrola velikosti kódu, sestavení, devět cílených a patnáct základních scénářů. Náraz a oprava prošly i na softwarovém WebGPU.

Krok 2 je hotový.

## Krok 3 · Vyhledávání okolního provozu

Auta, MHD a chodci vybírají okolní vozidla z buněk o straně 32 metrů. Při shodě rozhoduje původní pořadí aut a článků souprav. Vyjíždějící autobus i vzdálený vůz dokončující odbočení mají nadále přednost za stejných podmínek. Při dvanácti porovnáních během minuty na Klatovské se do milimetru shodovaly polohy aut, MHD i chodců. Po minutě bylo ve hře 99 aut, 17 viditelných spojů a 25 chodců. [Měření a snímky provozu](../E130/provoz/mereni.md)

Při 40 fyzikálních autech klesl průměrný počet prověřených překážek na dotaz ze 122 na 7 a čas hledání o 33–35 %. Celková snímková frekvence kolísala. Prošlo všech 780 testů JavaScriptu a 25 prohlížečových scénářů včetně celé základní sady. Prošlo také sestavení, lint, formát, kontrola velikosti kódu a 65 testů Pythonu (jeden další vyžaduje úplný archiv).

## Krok 3 · Geometrie výjezdů

Při zaplnění paměti geometrie se přepíše jediný starší výjezd ve stejné skupině. Při dotazu se nevytváří textový klíč a rozměry pruhu i mezery zůstávají přesné. V minutě provozu na Klatovské připadlo v obou verzích na 24 413 dotazů 74 výpočtů geometrie. V zátěžové zkoušce s 2 200 různými výjezdy se současně používaný výjezd počítal jednou místo třikrát. [Měření a snímky výjezdů](../E130/vyjezdy/mereni.md)

V obou měřeních špičky po úpravě bylo 59,8 snímku/s, původní verze dosáhla 59,8 a 50,6. Přínos pro celkovou plynulost se spolehlivě vyčíslit nepodařilo. Místně prošlo všech 784 testů JavaScriptu a 22 scénářů v Chromiu, lint, formát, kontrola velikosti kódu a sestavení.

## Krok 3 · Letecké snímky terénu

Na pěti místech mezi náměstím a Bolevákem a při návratu se shodovaly masky zeleně i počty dlaždic se snímkem. Pro čtení bloků stačila jedna plocha místo 33. Pozdě načtený detail ulice vždy použije aktuální podklad. Po uvolnění snímku se ulice překreslí i bez něj. [Měření a fotografie](../E130/ortofoto/mereni.md)

Za minutu letu dlouhého 3,85 km přečetly obě verze 19 bloků. Po úpravě bylo 59,1 snímku/s v obou letech, kratší pauzy úklidu paměti se neprokázaly. Prošlo 784 testů JavaScriptu, 25 scénářů v Chromiu, tři na softwarovém WebGPU, lint, formát, kontrola velikosti kódu a sestavení.

## Krok 3 · Překážky před kamerou

Při pohledu shora si kamera ponechává seznam překážek a body průniku s mostovkami pro další snímek. Ve čtyřech místech se při 360 aktualizacích shodovaly překážky i přesné souřadnice zásahů. U neprázdných výsledků stačil jeden seznam místo 270 a tři body místo 360. [Měření a snímky kamery](../E130/kamera/mereni.md)

V obou dvojicích jízd se frekvence shodla na 59,7 a 59,3 snímku/s. Kratší pauzy úklidu paměti se neprokázaly. Prošlo 786 testů JavaScriptu, 22 scénářů v Chromiu, lint, formát, kontrola velikosti kódu a sestavení.

## Krok 3 · Úklid úlomků

Při úklidu 200 těles po dvaceti klesl počet výpočtů zorného pole z 1 100 na 10. U všech 340 zkušebních úlomků se při otáčení kamery shodovalo pořadí odebrání. [Měření úklidu](../E130/ulomky.md)

Místně prošlo 787 testů JavaScriptu, 23 scénářů v Chromiu, lint, formát, kontrola velikosti kódu a sestavení.

## Krok 3 · Minimapa

Ve 180 aktualizacích při chůzi, jízdě autem a v tramvaji klesl počet příprav značek ze 180 na 90 a hledání zastávek ze 120 na 60. Všech 90 překreslení se shodovalo v obraze, značkách i bodech tras. [Měření minimapy](../E130/minimapa.md)

Prošlo 787 testů JavaScriptu, 20 scénářů v Chromiu, lint, formát, kontrola velikosti kódu a sestavení.

Následuje odstranění dočasné kopie seznamů překážek při řízení směny MHD. Zbývají další dočasné objekty v herní smyčce, uvolňování fyzikálních prostředků a ověření paměti.
