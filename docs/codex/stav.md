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

Trsy mají podle výšky vlastní geometrii. Ve třech pohledech v Ultra zůstalo rozmístění stejné, trojúhelníků porostu ubylo o 63,5–64,3 %. Při zastavené kameře klesl přenos z 1 460 200 bajtů za snímek na nulu. U Klabavy klesl čas GPU pevného pohledu z 5,05 na 3,44 ms. Ve dvou dvojicích jízd v Ultra zůstalo 58,5 FPS, příprava i GPU přesahovaly rozpočet. [Měření, kontroly a snímky trávy](../E130/trava/mereni.md)

## Krok 2 · Atlas dopravních značek

Štíty v jedné dlaždici se vykreslí jedním voláním, odlomený štít si ponechá svůj symbol. Při odjezdu se uvolní data štítů, sloupků i světel. Na náměstí a na Klatovské klesl počet volání pro štíty z 16 na 4. V šesti pevných pohledech přibylo nejvýše 0,02 % trojúhelníků celé scény. Čas přípravy a GPU v ranní špičce ve dvou dvojicích klesl a v jedné vzrostl. [Měření, kontroly a snímky značek](../E130/znacky/mereni.md)

## Krok 2 · Stromy

U blízkých opadavých stromů, keřů a ovocných stromů se test průhlednosti používá v zimě. Výpočet listoví a kůry respektuje povrch a vzdálenost. Při stavbě vzdálených stromů odpadá kopírování geometrie. V letním parku klesl čas GPU blízkých stromů z 0,389 na 0,328 ms, při jízdě městem zůstalo 58,5 FPS. Počáteční nárůst času celého zimního pohledu z vrtulníku o 11,2 % se při střídání verzí nepotvrdil (+0,1 %). [Měření, kontroly a snímky stromů](../E130/stromy/mereni.md)

## Krok 2 · Pouliční lampy

Na náměstí Republiky se u 4 504 lamp ve 128 načtených dlaždicích snížil počet přepočtů polohy pevných skupin a modelů z 256 na nulu za snímek. Výsledek platí pro den i noc. Po nárazu autem sloup zmizí i se světlem, po návratu zůstane poškozený a ve čtyři ráno se opraví. [Měření a snímky lamp](../E130/lampy/mereni.md)

Při noční jízdě se příprava vešla do 6 ms v každém běhu, čas GPU kolísal nad 12 ms. V pevném nočním pohledu vyšlo GPU 6,20 → 6,27 ms. Prošlo všech 775 testů JavaScriptu, lint, formát, kontrola velikosti kódu, sestavení, devět cílených a patnáct základních scénářů. Náraz a oprava prošly i na softwarovém WebGPU.

Krok 2 je hotový.

## Krok 3 · Vyhledávání okolního provozu

V mřížce o straně buňky 32 m klesl při 40 fyzikálních autech počet prověřených překážek na dotaz ze 122 na 7 a čas hledání o 33–35 %. Polohy aut, MHD a chodců se ve 12 porovnáních na Klatovské shodly do milimetru. [Měření provozu, snímky a kontroly](../E130/provoz/mereni.md)

## Krok 3 · Geometrie výjezdů

Při 24 413 dotazech v minutě špičky se v obou verzích geometrie počítala 74krát. Mezi 2 200 různými výjezdy se současně používaný výjezd spočítal jednou místo třikrát. Přínos pro celkovou plynulost se spolehlivě vyčíslit nepodařilo. [Měření, snímky a kontroly výjezdů](../E130/vyjezdy/mereni.md)

## Krok 3 · Letecké snímky terénu

Při letu mezi náměstím a Bolevákem stačila pro čtení bloků jedna plocha místo 33. Na pěti místech i při návratu se shodly masky zeleně a počty pokrytých dlaždic. Kratší pauzy úklidu paměti se neprokázaly. [Měření letu, fotografie a kontroly](../E130/ortofoto/mereni.md)

## Krok 3 · Překážky před kamerou

Při pohledu shora si kamera ponechává seznam překážek a body průniku s mostovkami pro další snímek. Ve čtyřech místech se při 360 aktualizacích shodovaly překážky i přesné souřadnice zásahů. U neprázdných výsledků stačil jeden seznam místo 270 a tři body místo 360. [Měření a snímky kamery](../E130/kamera/mereni.md)

V obou dvojicích jízd se frekvence shodla na 59,7 a 59,3 snímku/s. Kratší pauzy úklidu paměti se neprokázaly.

## Krok 3 · Úklid úlomků

Při úklidu 200 těles po dvaceti klesl počet výpočtů zorného pole z 1 100 na 10. U všech 340 zkušebních úlomků se při otáčení kamery shodovalo pořadí odebrání. [Měření úklidu](../E130/ulomky.md)

## Krok 3 · Minimapa

Ve 180 aktualizacích při chůzi, jízdě autem a v tramvaji klesl počet příprav značek ze 180 na 90 a hledání zastávek ze 120 na 60. Všech 90 překreslení se shodovalo v obraze, značkách i bodech tras. [Měření minimapy](../E130/minimapa.md)

## Krok 3 · Směny MHD

Při řízení linky hra projde oba seznamy překážek přímo. Při porovnání autobusu a tramvaje se ve všech 7 200 krocích shodovala rychlost, poloha i zásahy ochranné brzdy. Odpadlo 7 200 dočasných seznamů. [Měření směn](../E130/smeny.md)

## Krok 3 · Herní ovladač

Při 7 200 čteních dvou ovladačů využily páčky jedno pracovní pole místo 28 800 a vstup zařízení dva záznamy místo 14 400. Výstupy i výběr aktivního ovladače se vždy shodovaly. [Měření ovladače](../E130/ovladac.md)

## Krok 3 · Světlomety okolních aut

Hra udržuje průběžný výběr nejvýše osmi vozů. V 1 200 polohách kamery se shodoval výběr, směry světel i vykreslované kužely. Při výběru ze 145 modelových aut klesl čas z 4,79–4,89 na 0,52–0,56 µs. [Měření a snímky světlometů](../E130/svetlomety/mereni.md)

## Krok 3 · Pouliční lampy

Při výběru přímo z dlaždic stačil pro 384 přepočtů jeden seznam. V každé poloze se v Ultra shodovalo pořadí všech 256 lamp, jas i kužely. [Měření a snímky náměstí](../E130/lampy-vyber/mereni.md)

V Ultra klesl čas výběru z 61–62 na 29 µs.

## Krok 3 · Barvy oblohy a mlhy

Ve 4 320 přepočtech za jasna, v dešti a mlze se shodly všechny barvy. Počet nových objektů barvy klesl ze 43 200 na nulu. [Měření a snímky svítání](../E130/barvy-oblohy/mereni.md)

Za ranní mlhy dosáhla nová verze 59,2 snímku/s, původní 59,5–59,6.

## Krok 3 · Výška země při vystupování

Na Wilsonově mostě, v tunelu a na střeše se shodlo všech 1 800 výsledných výšek. Stačilo sedm objektů Joltu místo 12 600. [Měření výstupu](../E130/vystup.md)

Dotaz v modelu dvou podlaží zrychlil z 1,41–1,42 na 0,30–0,31 µs.

## Krok 3 · Ukončení fyziky okolního provozu

Hra po uložení postupu uvolní kolizní těla ve správě okolního provozu. Auto předané hráči má vlastního správce. [Měření při odchodu ze hry](../E130/konec-provozu.md)

## Krok 3 · Ukončení fyziky MHD, dlaždic a vybavení ulic

Hra při odchodu uvolní také těla všech článků MHD, kolizní sítě dlaždic, zábradlí, zátarasů, lamp a značek. Po odchodu zbyla místo 1 307 těles dvě, žádné nepatří těmto správcům. [Měření a kontroly](../E130/konec-fyziky.md)

Prošlo 805 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu prošla s limitem 300 s jako na GitHubu paměťová zkouška E93, minutový otisk simulace, zastavení po chybě, všech devět zkoušek ukládání a 15 základních scénářů. Při výchozím limitu 90 s vypršely tři zkoušky ukládání (obnovení a předání mezi kartami), stejně i na revizi `b1312e7`.

## Krok 3 · Čtení kol ve fyzice aut

Smyk, vzduch a dotyky kol se ve fyzice auta počítají smyčkou, takže krok fyziky nevytváří dočasná pole. V 300 krocích jízdy se všechny tři hodnoty shodovaly s původním výpočtem a otisk simulace zůstal stejný. [Zkouška v `tests/physics-vehicle.test.js`](../../tests/physics-vehicle.test.js)

`ai-driver.js` zůstal beze změny. Vrací malý objekt, který volající ukládá jako předchozí vstup řízení. Jeho opětovné použití by mohlo přepsat vstup sdílený s hráčem, přínos je přitom nepatrný. Navrhuji ho ponechat.

Krok 3 je hotový. Následuje krok 4 (start, velikost hry a 2D mapa).
