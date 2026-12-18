# Grand Tour Pilsen

[**Hrát v prohlížeči**](https://jendandt.github.io/Grand-Tour-Pilsen/plna-hra/)

[![Stav kontrol na hlavní větvi](https://github.com/JendaNDT/Grand-Tour-Pilsen/actions/workflows/kontroly.yml/badge.svg?branch=main&event=push)](https://github.com/JendaNDT/Grand-Tour-Pilsen/actions/workflows/kontroly.yml)

Skutečná Plzeň jako otevřený svět v prohlížeči. Chodíš, jezdíš autem, tramvají, trolejbusem i autobusem,
létáš vrtulníkem, rozvážíš jídlo, vozíš zákazníky a ujíždíš policii – to vše v ulicích postavených ze skutečných
otevřených dat. Běží na počítači i na mobilu, bez instalace. Hra se dřív jmenovala Plzeň naplno.

Hra vykresluje výhradně přes **WebGPU**. Potřebuje aktuální Chrome nebo Edge (od verze 113,
na Androidu od 121), Safari 26 nebo Firefox 141 a novější. Prohlížeč bez WebGPU ukáže místo hry
vysvětlení. Záložní vykreslování WebGL 2 ani verze v enginu Godot už nejsou součástí hry
([rozhodnutí z 1. 12. 2026](docs/jen-webgpu.md)). Archivovanou verzi v Godotu najdeš pod značkou
[`godot-archiv-2026-11-20`](https://github.com/JendaNDT/Grand-Tour-Pilsen/tree/godot-archiv-2026-11-20/godot).

## Co ve hře je

- **Přesnější zvuk a zimní památky.** Zvuk kol se řídí skutečným povrchem silnice (dlažba mimo náměstí zní jako dlažba), start motoru a siréna mají správné posuvníky a zvukové balíky se po výpadku sítě stáhnou znovu. V noci leží kruhy světla pod lampami na chodnících a mostech na povrchu a v zimě leží sníh i na střechách katedrály, Borů a dalších památek. Auto hráče se u okraje světa zastaví 30 m před hranicí, což dřív hlídal jen starý kód. Čísla, snímky před a po i odchylky jsou v [protokolu E131](docs/E131.md).

- **Rychlejší vykreslování v Ultra a menší hra.** Voda v Ultra opravdu odráží okolí a čas grafické karty při jízdě klesl z 20,8 na 14,7 ms (cíl 12 ms zatím nesplněn). Hra v nasazené podobě je o necelé 4 MB menší a nízká kvalita nestahuje stromy, které nepoužívá. Čísla, snímky před a po i otevřené otázky jsou v [protokolu E130](docs/E130.md).

- **Nastavení a ovládání.** V pauze hned uvidíš změnu počasí i leteckého podkladu. Na telefonu máš za volantem tlačítko **R** pro návrat auta na silnici. Při zásahu hlídky vidíš průběh zatýkání a při hraní s ovladačem nápověda ukazuje jeho tlačítka. [Ukázky na počítači a telefonu (E129)](docs/E129.md)

- **Auta, kolo a vrtulník.** Auto po zastavení v kopci drží na místě. Kola reagují na propružení a silný náraz do herní lampy nebo značky umožní průjezd. Elektrokolo s jezdcem kopíruje svah a vrtulník po vypnutí asistence postupně vyrovná boční náklon. [Měření a srovnání jízdy na svahu (E128)](docs/E128.md)

- **Plynulejší provoz v ranní špičce.** Auta dávají přednost tramvajím při odbočování a zastavují chodcům na své výškové úrovni. Převrácený vůz uvolní cestu stejně jako jiný vrak. [Provoz na Miléniu a u Smetanových sadů (E127)](docs/E127.md)

- **Plynulé přechody mezi hrou, pauzou, mapou, minihrami a dotykovým ovládáním.** Rychlý přesun z pauzové mapy tě rovnou postaví do živé hry na novém místě s potvrzovací zprávou, hlášky mapy jsou vidět přímo nad mapou, přesun se zeptá i při vypůjčeném elektrokole a v terčích v Lobzích `Esc` otevře pauzu bez zahození rozehrané série. Dotyková tlačítka se při otevření mapy nebo pauzy spolehlivě uvolní, auto uložené v tunelu se vrátí bezpečně k portálu, z převráceného vrtulníku u země se dá vyprostit (`R`) i bezpečně vystoupit (`F`) a podél tramvajových tratí na Slovanské znovu navazuje vyvýšený 3D chodník. [Opravy přechodů, ovládání a regresí (E126)](docs/E126.md)

- **Přehlednější 2D mapa s ikonami, vrstvami, kartou místa, objevováním, živým provozem, rychlým přesunem a leteckým pohledem.** Na mapě (`M`) rozeznáš na první pohled památky, aktivity, garáž, vlastní zaparkované auto, vrtulníky, služebny, sdílená kola i zastávky MHD. Vrstvy můžeš přepínat (volba se ukládá), bez psaní vybírat z rychlých kategorií a vyhledávat i ulice bez diakritiky. Hlavička ukazuje postup objevených památek, prozkoumaného území i navštívených obcí, karta po kliknutí zobrazí zajímavosti památek, osobní rekordy miniher, nejbližší odjezdy MHD i stav auta a ještě před potvrzením vykreslí náhled trasy s odhadem času. Vrstva **Prozkoumanost** jemně odlišuje navštívené oblasti a tlačítka **Nejbližší neobjevená** a **Překvap mě** navrhují nové cíle. Na mapě jsou vidět všechny aktivní tramvaje, trolejbusy a autobusy PMDP s čísly linek, směrem, zvýrazněním trasy a navigací k příští zastávce, a při honičce se ukazují policejní hlídky v okolí i stav pátrání. Na už objevené památky, aktivity, garáž a zaparkované vlastní auto se mimo policejní pátrání můžeš jedním kliknutím bezpečně přenést tlačítkem **Přenést se sem**. Jediným tlačítkem **Letecky / Mapa** můžeš navíc přepnout mezi kreslenou mapou a skutečným leteckým pohledem z ortofota ČÚZK se zvýšeným kontrastem silnic a popisků. [Ikony a vrstvy (E120)](docs/E120.md) · [Karta místa a náhled trasy (E121)](docs/E121.md) · [Objevování území (E122)](docs/E122.md) · [Živá MHD a hlídky (E123)](docs/E123.md) · [Rychlý přesun (E124)](docs/E124.md) · [Letecký podklad (E125)](docs/E125.md)

- **Skutečné polohy lamp veřejného osvětlení v Plzni.** Všech deset městských obvodů Plzně má přes 23 tisíc sloupů, 300 fasádních konzol, 14 podhledových světel pod mosty a 69 převěsných lamp na lanech mezi domy podle technické mapy města bez vymyšlených lamp. Mimo Plzeň hra používá mapované sloupy OpenStreetMap a doplňuje osvětlení jen v obcích. [Stožáry (E104)](docs/E104.md) · [Nástěnné a převěsné lampy (E105)](docs/E105.md)

- **Hustší provoz na hlavních tazích.** Klatovskou, Domažlickou a další hlavní silnice ve špičce doplňují další auta. Jejich počet závisí na denní době, blízkosti tahu a nastavené kvalitě. [Porovnání dvou ulic](docs/E83.md)

- **Řidiči v koloně.** Když se auto vpředu rozjede, další řidič reaguje na zvětšující se mezeru. Pokud dvě auta stojí v jeho výjezdovém pruhu a za křižovatkou už není místo, může po deseti sekundách čekání zvolit volné povolené odbočení. [Zkouška v Božkovské a rozjezd deseti aut](docs/E82.md)

- **Chodci na přechodech.** Když padne zelená a auto nebo poslední článek tramvaje ještě zasahuje do zebry, chodec počká u kraje. Počká také před rozjetým autem, kterému do zebry zbývá méně než jeho brzdná dráha. Na mokré a zasněžené vozovce počítá s delší brzdnou dráhou. U tramvaje sleduje dráhu článků po kolejích i v oblouku. U odbočujících autobusů a trolejbusů zohlední i vybočení zádě. Když autobus nebo trolejbus vyjíždí ze zastávkového zálivu, chodec sleduje, zda jeho návrat do pruhu zasáhne zebru. Platí to i na přechodu bez semaforu. Řidič linkového vozu před šikmou zebrou nechá místo i pro bližší roh nárazníku. [Linka 32 s autem za sebou](docs/E81.md) · [Výjezd v Radobyčicích](docs/E80.md) · [Odbočení v Tylově](docs/E79.md) · [Příjezd linky 4](docs/E78.md) · [Sucho a sníh](docs/E77.md) · [Vůz na zebře](docs/E75.md) · [Příjezd auta na Klatovské třídě](docs/E76.md)

- **Od vlaku na trolejbus.** Cestující od spodního nádražního vchodu si podle jízdního řádu vybere odjezdovou 49. V Šumavské počká na volnou vozovku a na stanovišti 1 nastoupí do svého spoje. [Trasa a ověření](docs/E74.md)

- **Od trolejbusu k vlaku.** Na stanovišti 2 v Šumavské můžeš jít za cestujícím z příjezdové linky 49 až ke spodnímu vchodu hlavního nádraží. [Trasa a snímky](docs/E73.md)

- Na Karlovarské, v Kaplířově a v Zahradní terén u okraje vozovky zakrýval asfalt. Výšková úprava vykreslení srovnává i místa mezi sousedními dlaždicemi. [Srovnání a ověření](docs/okraje-silnic.md)

- Na Slovanské a dalších tramvajových ulicích se obrubník přizpůsobí poloze kolejí. Světlé klíny v kolejišti na Slovanské zmizely. [Srovnání a ověření](docs/chodniky-u-koleji.md)

- **Městské aktivity.** Na mapě vyhledej Škodaland nebo minigolf a nech se dovést k pěšímu vstupu ve V Lukách. Klávesou F nebo dotykovým tlačítkem můžeš projít zkušební pěší trasu, ukončit ji a zkusit znovu. [Příchod, ověření a snímky](docs/E52.md)

- **Sdílená elektrokola.** V mapě hledej Pilsen Bike. Hra zahrnuje všech 152 stanovišť z ověřeného seznamu PMDP. Hledání ukáže nejbližší místa a zapůjčené kolo můžeš vrátit na libovolném stanovišti s volnou kapacitou. [Ovládání a ověření](docs/E55.md#síť-stanovišť-po-pilotu) Na kole tlačítko Navigovat sem vykreslí zelenou trasu na mapě i minimapě. [Cyklistická navigace](docs/E56.md)

- **Minigolf ve Škodalandu.** U půjčovny za příjezdovou cestou stiskni F. Nastav směr a sílu, zahraj tři různé jamky a mezi nimi dojdi ke značce. Na každou jamku máš sedm úderů. Nejlepší součet za celou partii se uloží. [Postup a snímky](docs/E54.md)

- **Sportovní terče v Lobzích.** Na mapě vyhledej „terče“ a dojdi ke značce u ulice Ke Střelnici. Ve volném tréninku klikej na pohyblivý oranžový kotouč. Na telefonu nejdřív nastav kroužek prstem a potom klepni na **Zasáhnout**. V **Sérii deseti terčů** máš na každý kotouč pět sekund a jeden pokus. Po dokončení se uloží tvůj nejlepší výsledek. [Volný trénink](docs/E58.md) · [Bodovaná série](docs/E58-serie.md)

- **Kulečník U Papírny.** Vejdi do bowlingu na Papírnické 3 a zvol **Ke kulečníku**. Na výběr máš **Trénink**, osmičku **Proti počítači** nebo osmičku **Pro dva** na jednom telefonu. Kliknutím nebo dotykem na stole zamiř bílou kouli, nastav sílu a zvol **Strčit**. Při míření v osmičce ukazuje koule vedle údaje o tahu tvou skupinu. K rozehrané dráze se můžeš kdykoli vrátit. [Výběr režimu](docs/E66.md) · [Trénink](docs/E63.md) · [Pravidla osmičky](docs/E64.md) · [Hra proti počítači](docs/E65.md)

- **Pěšky do MHD po celé herní oblasti.** U otevřených dveří stiskni F. Všechny pravidelné tramvaje, autobusy i trolejbusy mají interiér podle herního modelu. V Tatře můžeš nastoupit do obou samostatných vozů, v článkové tramvaji mezi články projdeš za jízdy. Do trolejbusu nastupuj předními dveřmi. Pokud místo u výstupu zabírá auto, počkej, až odjede, nebo přejdi k jiným dveřím. [Ovládání a ověřené trasy](docs/E62.md)
- **Průchozí tramvaj linky 1.** Na zastávce přistup k otevřeným dveřím a stiskni F nebo dotykové tlačítko akce. Do prvního vozu spoje 685462 směrem na Bolevec můžeš nastoupit, projít se za jízdy, sednout si k oknu a v zastávce vystoupit jinými dveřmi. [Kde nastoupit a jak vůz ovládat](docs/E59.md)
- **Článková tramvaj linky 1.** Do předního článku spoje 685463 nastoupíš na zastávce. Uličkou můžeš projít až do zadního článku a v zastávce vystoupit jeho dveřmi. [Jízda článkovou tramvají](docs/E60.md)
- **Průchozí trolejbus linky 49.** Nastup předními dveřmi u hlavního nádraží. Spoj 692185 jede v 8:26 přes Pařížskou na Karlov. [Jízda trolejbusem](docs/E60.md#trolejbus-linky-49)
- **Průchozí autobus linky 33.** Přijď na stanoviště 4 na náměstí Republiky. Spoj 688856 jede v 8:20 přes Goethovu směrem na hlavní nádraží. [Jízda autobusem](docs/E60.md#autobus-linky-33)

- **Bowling U Papírny.** Na Papírnické 3 otevři jednu dráhu klávesou F nebo dotykovým tlačítkem. Nastav směr a sílu, dohraj deset kol a ulož si osobní rekord. [Ovládání a zkoušky](docs/E57.md)

- **Rozvoz pizzy na kole.** V nabídce **Zakázky** můžeš hledat podle pizzerie i podle doručovací adresy, také bez diakritiky. Při hledání podle adresy uvidíš, které podniky tam rozvážejí. Před přijetím vidíš délku cyklistické trasy, odměnu a čas na bonus. Jet můžeš po Plzni i do okolních obcí. Pizzu převezmi u výdeje a u domu ji předej pěšky. [Trasy a výplata](docs/E69.md) · [Hledání na telefonu](docs/E72.md)

- **Taxi po Plzni a okolí.** V osobním autě otevři **Zakázky → Taxi po Plzni a okolí**. Vyhledej cíl podle obce nebo ulice i bez diakritiky, vyzvedni cestujícího na uvedeném místě a podle minimapy ho dovez k pravému kraji u cíle. Z Prokopovy 21 na Masarykovo náměstí ve Starém Plzenci je to 10,2 km. [Nabídka a ověření](docs/E70.md) · [Hledání cíle](docs/E71.md)

- **Taxi podle potřeb cestujících.** V osobním autě otevři Zakázky a vyber běžnou jízdu, spěch na vlak nebo klidnou jízdu. Před přijetím vidíš nástup, cíl a výplatu. Zastav u pravého obrubníku ve směru jízdy. Za včasný příjezd na nádraží nebo plynulou jízdu můžeš získat bonus. [Trasy a ověření](docs/E53.md)

- Na vodních plochách v celé mapě se dá brodit a v hlubší vodě plavat. V řekách s mapovanou osou toku proud unáší plavce i plovoucí auta. Na střední a vyšší kvalitě se při pádu do vody objeví tříšť a kruhy. [Fyzika na celé mapě](docs/E51/voda-na-cele-mape.md) · [Srovnání hladiny u Wilsonova mostu a Ostende](docs/E51.md) · [Viditelný proud](docs/E51/proud.md)

- Na mostě Generála Pattona jsou oba jízdní pásy volné. Lampy z Jízdecké a Lochotínské se vejdou pod most. [Pohled z mostu a z Jízdecké před opravou a po ní](docs/E50.md)

- Příjezd ke kruhovému objezdu na Roudné je vyhlazený v obou směrech. Úprava jízdního povrchu pokračuje přes křižovatky v celé mapě. [Srovnání, jízdní zkoušky a měření všech silnic](docs/E49.md)

- Spodní Karlovarská pod Rondelem, Prokopova, K Valše i další podjezdy mají upravený povrch pro jízdu. [Měření a stejné pohledy před opravou a po ní](docs/E48.md)

- Před spuštěním se připraví celé okolí do jednoho kilometru od hráče, také při pokračování z uložené pozice. [Načítání a měření za jízdy](docs/E47.md)

- Po dopadení za lehčí čin se objevíš pěšky u nejbližší služebny. Pokud jsi během pátrání srazil chodce, vrátíš se po zatčení před věznici Bory. Služebny můžeš vyhledat v mapě třeba zadáním „služebna Rokycany“. [Pravidla a ověření míst](docs/E46.md)

- **Plzeňské dominanty.** Jubilejní branou Prazdroje se dá projet. Z vrtulníku rozeznáš tribuny ve Štruncových sadech, střechy Techmanie i vějíř lochotínského amfiteátru. [Všech dvanáct míst před úpravou a po ní](docs/E43.md)

- **Úvod a pauza.** Při prvním spuštění uvidíš náměstí Republiky. Uložená hra nabídne poslední polohu a tlačítko **Pokračovat**. Úvodní nabídka obsahuje hru, nastavení, ovládání a informace o hře. Zakázky, fotorežim a správu uložené hry najdeš v pauze. Otevřeš ji klávesou Esc nebo tlačítkem nabídky. Můžeš si prohlédnout mapu, nastavit cíl a vrátit se stejným autem do stejné chvíle. [Úvod a pauza](docs/E42.md) · [Čitelnost položek a nastavení na telefonu](docs/E45.md)

- **Hrát tady a teď.** V pauze klepni na toto tlačítko a povol prohlížeči přístup k poloze. V herní oblasti tě hra postaví pěšky poblíž telefonu a přepne na dnešní datum a čas v Plzni. Mimo oblast zůstaneš na místě a mapa šipkou ukáže směr k telefonu. Hra požádá o polohu jen při stisku. Souřadnice zpracuje v prohlížeči, na server je neposílá. V běžném uloženém postupu se po přesunu ukládá nová poloha postavy.


- Po potvrzení cíle na mapě zůstane značka na vybraném místě. Pěšky se můžeš nechat vést od muzea k lávce u Strouhy nebo na zastávku Slovany. [Pěší navigace](docs/E34.md)

- Řidiči pouštějí lidi čekající u zebry. V sadech můžeš potkat chodce mířící od muzea ke Strouze, u hlavního nádraží sledovat výstup a nástup a v Radobyčicích výjezd autobusu ze zálivu. [Chování provozu ve hře](docs/E30.md)

- **Z Plzně až do Dobříva.** Území má 33,2 × 19,7 km (zhruba 653 km²). Do Rokycan dojedeš
  po D5 nebo po místních silnicích a dál přes Hrádek do Dobříva. Mapa obsahuje 103 tisíc budov
  (přibližně tři čtvrtiny s výškou z měření ČÚZK), 41 tisíc silnic a cest, řeky, rybníky, lesy a parky.
- **Skutečný terén**: kopce a údolí řek podle výškopisu ČÚZK (Lochotín je o 60 m výš než náměstí
  Republiky, Chlum o 100 m, Radyně o 250 m), 1179 silničních a kolejových mostů a dva průjezdné
  tubusy tunelu Valík. Auta se naklánějí podle svahu, do kopce zpomalují. Pěšího hráče u okraje mostu zastaví zábradlí nebo historická kamenná zídka.
- **Krajina mezi obcemi.** Na vybraných svazích a v údolích má terén hustší výškovou síť.
  Po celé mapě se střídají povrchy polí, luk, lesů, břehů a obcí podle mapových ploch.
  Zblízka mají trávníky, lesní hrabanka, pole a štěrk plynulé zvlněné hranice po půl metru,
  fotografie trávy se neopakuje, pěšiny nesou hlínu nebo štěrk místo trávy a chodníky
  zmoknou i zasněží spolu se silnicí. Chodníky, obrubníky, náměstí a pěší zóny mají dlažbu
  z fotografií: mozaiku v centru, žulové kostky na náměstí a betonové dlaždice u nádraží.
  Pěšiny, cyklostezky a polní cesty mají zblízka ostrý, mírně nepravidelný okraj a povrch
  podle OpenStreetMap (asfalt, dlažba, mlat, štěrk nebo hlína) se sešlapanou trávou kolem;
  tráva na ně neleze. Chodníky se řídí mapou: kde ho mapa kreslí zvlášť za trávníkem, leží
  chodník tam a u vozovky je jen obrubník; chodník u obrubníku má šířku podle mapy a nikde
  není dvakrát. Ve městě mají zahrady, předzahrádky a trávníky mezi domy zeleň a trávu podle
  leteckého snímku, dvory a parkoviště zůstávají šedé. Kolem hráče roste hustá tráva ve třech
  tvarech v barvě země a její okraj se ztrácí postupně (`?trava=puvodni` vrací dřívější trávu).
  [Detail terénu (E106)](docs/E106.md) · [Dlážděné povrchy (E107)](docs/E107.md) ·
  [Povrch cest z mapy (E108)](docs/E108.md) · [Ostré pěšiny (E109)](docs/E109.md) ·
  [Chodníky podle mapy (E110)](docs/E110.md) · [Hustší tráva (E111)](docs/E111.md) ·
  [Zeleň ve městě (E112)](docs/E112.md)
- **Skutečné počasí v Plzni.** Hra při startu stáhne aktuální stav a předpověď pro Plzeň z Open-Meteo a podle ní sněží, prší, mlží se nebo svítí slunce. Sníh a mokro na zemi vycházejí z toho, co v posledních hodinách skutečně napadlo. Při výpadku sítě, nebo když herní čas leží mimo předpověď (zhruba dva dny zpět a tři dny dopředu), platí dosavadní simulace. V **Nastavení** je přepneš na simulované počasí nebo na vždy jasno a vidíš tam, co hra právě ukazuje. Hra posílá jen pevné souřadnice Plzně. [Zadání](docs/codex/E132.md) · [Protokol E132](docs/E132.md)
- **Přístřešky zastávek z Blenderu.** Přístřešky MHD mají model z programu Blender: stojky s patkami, střechu na krakorcích s lemem, rám se středním sloupkem a dvě tabule skla s kontrastními pruhy pro slabozraké. Sklo jde autem rozbít jako dřív, rám zůstane stát. Model sestavuje skript, takže jde upravit změnou čísla a otevřít v Blenderu. `?modely=0` v adrese hry vrátí původní jednoduché kvádry. [Zadání](docs/codex/E133.md) · [Protokol E133](docs/E133.md)
- **Věž katedrály z Blenderu.** Hlavní věž katedrály sv. Bartoloměje má ve střední a vyšší předvolbě nový model z programu Blender: pilíře se stupni a sedlovými stříškami, zapuštěná okna zvonice s žaluziemi, kamenné rámy ciferníků, obloučkový vlys pod ochozem, litinové zábradlí, ustoupené patro s okny a osmibokou měděnou špici se čtyřmi štítky. Rozměry jsou z městského měření, tvary podle fotografií. Hodiny ukazují čas jako dřív. Nízká předvolba a `?modely=0` kreslí věž jako dřív. [Zadání](docs/codex/E134.md) · [Protokol E134](docs/E134.md)
- **Živější postavy.** Postavy mají oči s bělmem a barevnou duhovkou, klenuté obočí, oblý nos a rty. Chodci, kteří čekají u přechodu nebo na zastávce, koukají do telefonu, dají ruce v bok, přešlapují a rozhlížejí se. Před rychlým autem uskočí, při klaksonu sebou trhnou a otočí hlavu. Když pěšky zamáváš (H, pravé tlačítko kříže na ovladači nebo 👋 na telefonu), chodci, kteří tě vidí, zamávají zpět. Hráč se při rozběhu předkloní, při prudkém zastavení zabrzdí a při otočce na místě přešlapuje. `?animace=puvodni` vrátí pohyby z E136. [Zadání](docs/codex/E137.md) · [Protokol E137](docs/E137.md)
- **Postavy z Blenderu.** Hráč i chodci mají nové postavy z programu Blender s lidskými proporcemi. Chodci jsou napůl muži a napůl ženy, mají sedm účesů, oči, obočí, uši a nos, košile, halenky s výstřihem, batohy a kšiltovky. Hlavní postava nosí žlutou rozepnutou bundu, tmavé tričko, džíny a bílé tenisky. Tělo se v kloubech ohýbá plynule a při pádu zůstane celé. `?modely=0` vrátí postavu z kódu. [Zadání](docs/codex/E136.md) · [Protokol E136](docs/E136.md)
- **Celá katedrála z Blenderu.** Loď, presbytář, Šternberská kaple, sakristie, jižní předsíň a přístavky katedrály sv. Bartoloměje mají ve střední a vyšší předvolbě model z programu Blender. Zdi mají sokl a římsy, okna jsou zapuštěná do zdi, opěrné pilíře ustupují ve stupních a nesou stříšky se štítky a fiály. Střechy mají přesah, hřebenáče, vikýře a dva sanktusníky, kaple má fiály a předsíň měděnou střechu. Rozměry jsou z městského měření, tvary podle fotografií. Věž a loď se načítají každá zvlášť: když jeden model chybí, druhá část zůstane. Nízká předvolba a `?modely=0` kreslí katedrálu jako dřív. [Zadání](docs/codex/E135.md) · [Protokol E135](docs/E135.md)
- **Hezčí auta z Blenderu.** Všechna osobní auta (Fabia II hráče, sedan, kombi, SUV, dodávka, sporťák, pick-up, taxi a policie) mají model z programu Blender. Karoserie je hladká a zaoblená, s okny, sloupky, zrcátky a spárami dveří. Světlomety mají čočku a reflektor, vpředu je maska, sání a mlhovky, vzadu koncová a couvací světla a obě SPZ s modrým pruhem EU. Kola mají pneumatiku a disky pěti vzorů. Zblízka se kreslí plný model, dál od kamery lehký; nízká předvolba má vždy lehký. Poškození funguje jako dřív a utržené dveře nebo kapota odnesou i své kliky, mřížku a lišty. `?auta=puvodni` nebo `?modely=0` vrátí auta z kódu. [Zadání](docs/codex/E138.md) · [Protokol E138](docs/E138.md)
- **Hezčí MHD z Blenderu.** Článková tramvaj 40T, Tatra T3R.PLF, autobus SOR NS 12 i trolejbus Škoda 26Tr mají model z programu Blender podle skutečných plzeňských vozů a v barvách PMDP, bez log. Čela mají zaoblené tvary, velké čelní sklo, světlomety, obrysová a koncová světla a ceduli s linkou. Boky mají pás oken se sloupky, dveře s křídly, kola a podvozky, na střeše jsou sběrače, střešní skříně a u trolejbusu tyče. Uvnitř jsou nová sedadla, tyče se zastávkovými tlačítky, madla, stropní světla, displeje a stěna kabiny nebo stanoviště řidiče. Zblízka se kreslí plný model, z dálky lehký; nízká předvolba má venku vždy lehký. Dveře, cedule, směrovky a noční okna fungují jako dřív. `?mhd=puvodni` nebo `?modely=0` vrátí vozy z kódu. [Zadání](docs/codex/E139.md) · [Protokol E139](docs/E139.md)
- **Trolejbus se třemi dveřmi.** Trolejbus Škoda 26Tr má troje dveře, kola a délku 12 m podle výkresu výrobce: přední dveře hned u čela, prostřední mezi koly, zadní za zadními koly. Sedadla na straně dveří jsou jen mezi dveřmi, naproti prostředním dveřím je volné místo pro kočárky a vozíky. Nastupuje se předními dveřmi, vystoupit jde všemi třemi. Platí pro model z Blenderu i vůz z kódu. [Zadání](docs/codex/E140.md) · [Protokol E140](docs/E140.md)
- **Ničení aut a MHD.** Auta se při nárazu mačkají podle skutečných nárazových zkoušek: v 50 km/h je předek viditelně zmačkaný, při nárazu do zdi v 56 km/h asi o půl metru a kabina vydrží nejdéle. Odlétají nárazníky, kapota, víko kufru, zrcátka a dveře, sklo praská a vypadává, rozbitá světla zhasnou a po silném nárazu rohem upadne kolo (auto si sedne na roh a táhne do strany). Úplně zničené auto kouří, pak hoří, zčerná a vychladne, ale nevybuchne; oprava v garáži ho vrátí jako nové. Autobusy, trolejbusy a tramvaje se po nárazu promáčknou, ztratí zrcátko nebo kryt nárazníku, sklo popraská a jedou dál. Kouř a oheň vypne volba „Částice“. [Zadání](docs/codex/E141.md) · [Protokol E141](docs/E141.md)
- **Zvuky ničení.** Rozbité okno auta zacinká střepy (víc rozbitého skla zní silněji), rozbité světlo krátce praskne a odpadlý díl je slyšet, když dopadne a odskočí: malé zrcátko tiše, nárazník nebo dveře plechově. Zničené auto po kouři jednou hlasitě vzplane, pak oheň praská a hučí, při doutnání tichne a po vychladnutí utichne úplně. Čelní sklo autobusu, trolejbusu nebo tramvaje při nárazu praskne. Všechny zvuky jsou nahrávky CC0 z Freesound.org, řídí je posuvník „Nárazy, klakson, siréna a dveře“ a ve [zvukové zkušebně](docs/E96.md) mají vlastní řadu tlačítek. [Zadání](docs/codex/E142.md) · [Protokol E142](docs/E142.md) · [Ukázka (MP3, 24 s)](docs/E142/zvuky-niceni.mp3)
- **Skřípění plechu.** Auto, které se bokem otírá o zeď, svodidlo, zábradlí, jiné auto nebo autobus, skřípe kovem o kov: čím rychleji se otírá, tím hlasitěji a výš, a když se přestane dotýkat, skřípění během čtvrt sekundy dozní. Převrácený nebo na boku ležící vrak drhne po silnici a auto, kterému upadlo kolo, drhne nábojem, dokud jede. Běžná jízda a přejetí obrubníku neskřípou. Promáčknutý autobus, trolejbus nebo tramvaj zazní dutým plechem ve třech silách podle hloubky promáčknutí. Nahrávky jsou CC0 a CC BY z Freesound.org, řídí je posuvník „Nárazy, klakson, siréna a dveře“ a ve [zvukové zkušebně](docs/E96.md) je najdeš mezi místy a v řadě ničení. [Zadání](docs/codex/E143.md) · [Protokol E143](docs/E143.md) · [Ukázka (MP3, 18 s)](docs/E143/skripeni-plechu.mp3)
- **Realističtí chodci a hlavní postava.** Hráč i chodci jsou realističtí lidé z otevřených dat MakeHuman: věrné proporce, obličej s očima a obočím, kůže, látky, boty a vlasy z fotografických textur. Na ulici potkáš muže a ženy od 25 do 75 let, vysoké 1,60–1,90 m, ve 40 podobách (tričko a džíny, košile, oblek, halenka se sukní, sportovní oblečení, kšiltovka nebo batoh, sedm účesů). Hlavní postava má dál žlutou rozepnutou bundu, tmavé tričko, tmavomodré džíny, bílé tenisky a krátké hnědé vlasy. Postavy dostávají světlo oblohy a ve stínu domu ztmavnou. Zblízka se kreslí podrobný model, dál zjednodušený a v dálce nejjednodušší, takže dav na náměstí má méně trojúhelníků než dřívější postavy; nízká předvolba a telefon stahují poloviční texturu. `?postava=stylizovana` vrátí postavy z Blenderu (E137), `?postava=puvodni` kvádry, `?modely=0` postavu z kódu; `?textury-postav=0` vypne textury, `?stiny-postav=0` stíny na postavách a `?urovne-postav=0` úrovně podrobnosti. [Zadání](docs/codex/E144.md) · [Protokol E144](docs/E144.md)
- **Policisté v ulicích a při zatýkání.** Po náměstí Republiky, kolem hlavního nádraží a u služeben chodí pěší hlídky po dvou (6:00–22:00) a před služebnami stojí policisté. Když tě hlídka dopadne, policista vystoupí z auta, doběhne k tobě a ukáže „stůj“, ty zvedneš ruce, obraz ztmavne a hra tě převede ke služebně jako dřív; pokuta i cíl se nemění. Scénu přeskočíš libovolnou klávesou, tlačítkem ovladače nebo klepnutím, a když stihneš ujet, policista se vrátí do auta a honička pokračuje. Policisté vycházejí z postav Rocketbox bez nápisů a odznaků; hotové jsou i modely dělníků, řidičů MHD a pošťáka pro další etapy. `?profese=0` vrátí hru bez policistů, `?zatykani=puvodni` zatýkání bez scény a `?profese=ukazka` postaví všechny profese do řady před hrdinu. [Zadání](docs/codex/E145.md) · [Protokol E145](docs/E145.md)
- **Pracovní místa s dělníky.** Ve všech čtyřech obvodech Plzně je 12 pracovních míst u silnic a tramvajových tratí: výkop, hromada hlíny, červenobílé zábrany, kužely a tabule „Práce na silnici“. Ve všední dny 7:00–15:30 na nich pracují dva nebo tři dělníci: jeden kope lopatou, další se opírá o lopatu, rozhlíží se nebo stojí u výkopu a po chvíli se vystřídají. Před autem uskočí, lopatu pustí na zem a do 10 s jsou zpátky; leknou se klaksonu a na zamávání odpoví. Kužely a zábrany jde autem rozházet, druhý den ve 4:00 jsou zpátky. V noci na zábranách blikají výstražná světla, pěšky se do ohrazení nedostaneš. `?prace=0` vrátí hru bez pracovních míst, `?prace=vzdy` ukáže dělníky kdykoli a `?svetla-prace=0` vypne světla. [Zadání](docs/codex/E146.md) · [Protokol E146](docs/E146.md)
- **Řidiči MHD a pošťák.** V tramvajích, trolejbusech a autobusech sedí za průhledným čelním sklem řidiči a řidičky: v článkové tramvaji a Tatře vpředu ve směru jízdy, v autobusu a trolejbusu vlevo vpředu. Drží volant nebo jízdní páku a v zastávce s otevřenými dveřmi se podívají ke dveřím. Zvenku je vidíš do 60 m, za sklem je i stanoviště se sedačkou a pultem. Při svezení je řidič vidět z místa cestujícího, v tramvaji oknem ve dveřích kabiny; v autobusu a trolejbusu dojdeš jen k přepážce. Ve všední dny 8:00–12:00 chodí po městě pošťák nebo pošťačka s brašnou, zastavuje se u domů a podává poštu do schránky; před autem uskočí a lekne se klaksonu jako ostatní chodci. V nízké předvolbě je řidič vidět jen při svezení. `?ridici=0` vrátí vozy bez řidičů, `?postak=0` hru bez pošťáka a `?postak=vzdy` ukáže pošťáka kdykoli. [Zadání](docs/codex/E147.md) · [Protokol E147](docs/E147.md)
- **Počasí, oblaka, paprsky a fotorežim.** Déšť prodlužuje brzdnou dráhu, sníh pokrývá střechy a dlažbu. Počasí můžeš v nastavení přepnout na simulované nebo na vždy jasno. Objemová oblaka reagují na směr a barvu slunce (při východu a západu zlátnou a mají prosvícené okraje) a sluneční paprsky mezi domy a stromy fungují čistě i za jízdy autem s přepínačem v nastavení. Fotorežim zastaví čas a uloží vlastní snímek PNG. Na předvolbě Ultra lze pro fotografii zapnout objemové sluneční paprsky parametrem `rays=1` v adrese hry. [Ovládání a ověření E24](docs/E24.md) · [Obloha a paprsky E102](docs/E102.md)

- **Tři úseky města při chůzi.** Na Americké, v Dřevěné a u hlavního nádraží mají vybraná průčelí vlastní přízemí. Dlažba a městský mobiliář respektují prostor pro dopravu a pěší. U hlavního nádraží čtyři modré označníky ukazují čísla stanovišť z herního jízdního řádu. Ke čtyřce se přichází od severního přechodu. Před hlavní budovou vede souvislá dlažba od Mikulášské až ke spodním dveřím. Průčelí poznáš podle zelených kupolí, velkého obloukového okna a názvu nádraží nad vchodem. Pod otevřenými mapovými přístřešky lze projít i jinde ve městě. [Denní a noční pohled na průčelí](docs/E25/pruceli-nadrazi.md) · [Snímky přednádraží](docs/E25/prednadrazi.md) [Rozsah a předlohy E25](docs/E25.md)
- **Roční období, malované stromy, noční atmosféra a stopy kol.** Čtyři druhy stromů mají členité malované koruny a stupňovité jehličnany s jemnou kresbou listoví i kůry zblízka, prosvítáním slunce v protisvětle a poryvy větru; vzdálené lesy navazují přegenerovaným atlasem. Voda pod Wilsonovým mostem proudí, na jezech se tvoří pěna, ve dne drží kola aut i chodce na zemi kontaktní stíny, v noci a mlze svítí lampy i světlomety měkkými objemovými kužely a za smykem, prudkým brzděním či jízdou ve sněhu zůstávají na silnici stopy pneumatik; efekty lze vypnout v nastavení. [Snímky a měření E23](docs/E23.md) · [Malované stromy E101](docs/E101.md) · [Ukotvení, kužely a stopy E103](docs/E103.md)
- **Kompletní síť PMDP.** Tramvaje, trolejbusy i denní a noční autobusy obsluhují 51 linek z vybraného
  jízdního řádu. V mapě najdeš jednotlivá stanoviště a u nich odjezdy s cílem spoje. Do vozu
  nastoupíš klávesou F u otevřených dveří. Tabule zohledňuje polohu viditelných vozů.
- **Prostorový zvuk.** Každý motor, klakson a hlášení zastávky zní od svého vozidla.
  Motory aut hrají skutečné nahrávky z Freesound.org: běžné auto, SUV a dieselová dodávka mají
  vlastní zvuk, který sleduje otáčky, plyn a řazení. Kola znějí jinak na asfaltu, dlažbě a štěrku,
  ve smyku pneumatiky pískají a ve vyšší rychlosti je slyšet vítr. Nárazy znějí podle síly,
  ulomená lampa, rozbitý přístřešek nebo kamenné zábradlí podle materiálu. Rozbité okno a světlo
  auta, dopad odpadlého dílu, prasklé sklo MHD a hořící vrak mají vlastní zvuky. Klakson, dveře auta,
  šplouchnutí a policejní siréna jsou také z nahrávek a každý zvuk má několik variant. Tramvaje,
  trolejbusy a autobusy mají vlastní nahrávky stání a jízdy, dveří, zvonku, klaksonu a syčení brzd,
  Tatra a nízkopodlažní tramvaj znějí za jízdy každá jinak. Město zní ve dne jinak než v noci,
  déšť, řeka, jez, vrtulník a hamr hrají nahrávky. V tunelu je ozvěna a projíždějící vozidlo
  při míjení sníží tón; obojí lze v nastavení vypnout. Odměna, neúspěch a objevení místa hrají
  nahrávky. Hlasitosti jsou vyvážené podle měření a v nastavení má každá skupina vlastní posuvník:
  vozidla, nárazy a klakson, město a voda, hlášení zastávek, odměny. Nahrávky si můžeš přehrát ve [zvukové zkušebně](docs/E96.md) (adresa hry s `?zvuky`). Nahrávky navíc (kandidáti, 3,8 MB) se do nasazené hry nekopírují, zkušebna je nabízí jen ve vývojové verzi.
  U vody je slyšet tok nebo jez. U hamru zní mechanismus během práce kol. Zvuk lze vypnout v nastavení.
- **Auta**: zaparkovaná i v provozu, osm typů, jízdní fyzika se smykem a poškozením. Od etapy E138
  mají model z Blenderu s hladkou karoserií, světly, maskou a disky kol; na nízké kvalitě se kreslí
  jeho lehčí úroveň. [Nové modely aut a MHD](docs/auta-a-mhd.md) · [Auta z Blenderu (E138)](docs/E138.md)
- **Dopravní značení**: navigace i provoz respektují jednosměrky, zákazy vjezdu a odbočení.
  Auta dávají přednost a zastavují u stopek. Světla pro chodce, auta a MHD na křižovatce mají
  společný herní cyklus. U rychloměru se zobrazuje doložený limit pro směr jízdy.
  Při odbočování vlevo auta dávají přednost i protijedoucí MHD. [Ověření na Americké](docs/oprava-kolony-americka.md)
- **Denní rytmus ulic.** Na měřených tazích v centru i dalších částech Plzně se provoz mění
  podle hodinových profilů pro pracovní den a víkend. Počet aut a chodců v okolí hráče závisí také
  na zvolené grafické kvalitě. U zastávek přibývají lidé podle blížících se odjezdů. Auta při zaplněném výjezdu čekají před
  křižovatkou i na zelenou.
- **Zakázky.** Rozvážej jídlo nebo voz zákazníky po skutečných adresách. Rozvoz k Boleváku můžeš
  splnit autem přes Lochotín a Bolevec nebo tramvají a autobusem s pěším předáním u rybníka.
- **Vlastní vůz.** V garáži u hlavního nádraží koupíš malé auto za 1 350 Kč. Ukládá se jeho stav
  i namontované úpravy. Na mapě vyhledej **Garáž u hlavního nádraží**. Po příjezdu vyber garáž na mapě a stiskni **Otevřít garáž**.
- **Směny MHD.** V pauze otevři **Zakázky → Řídit linku MHD** a vyber směr tramvaje 1, trolejbusu 16 nebo autobusu 30. Na přidělené
  trase řídíš plyn, brzdy a dveře. Odměnu určí obsluha zastávek, rozpis, pravidla a plynulost.
- **Policie**: za krádež auta nebo nebezpečnou jízdu po tobě jde, dá se ujet nebo skončit s pokutou.
- **Vrtulníky**: stojí na heliportech (FN Lochotín, pivovar, Bory) a na náměstí Republiky,
  přistávat jde i na střechách. Po nastoupení se roztočí rotor. Pro vzlet podrž mezerník nebo dotykové tlačítko ▲.
- **Měřené centrum.** Čtyři mapové listy městského 3D modelu dodávají zaměřené střechy a římsy.
  Materiály plzeňských domů vycházejí z typu budovy a městského obvodu. U vodního hamru v Dobřívě
  uvidíš šindelovou střechu, dřevěné vantroky a čtyři otáčející se vodní kola.
- **53 míst k objevení** včetně vodního hamru v Dobřívě. Na velké mapě vyhledáš obce a památky
  i bez diakritiky. Modré tečky vedou poslední úsek k hamru pěšky, červené příčky označují
  uzavírky na okraji mapy. Hra střídá den a noc, ukazuje den v týdnu a ukládá datum i postup.
  Hodiny u minimapy lze skrýt v nastavení.

Vydání 0.2.0 (23. 11. 2026, revize `99b1463`) obsahuje společnou fyziku vozidel v Joltu, kontrolu stažených mapových podkladů, chodníky, zaoblené rohy a sklon silnic, klidnější a ostřejší obraz, celou obrazovku a možnost obnovit předchozí vydání se stejným uloženým postupem. [Ověření vydání a postup návratu](docs/E26.md#vydání-020)

## Ovládání

| Klávesa | Co dělá |
| --- | --- |
| W A S D / šipky | chůze, řízení |
| Myš | tažením otáčíš pohled za hráčem, kolečkem měníš odstup. Pěšky se můžeš podívat i přímo nad hlavu. V nastavení můžeš zapnout volné rozhlížení při chůzi. Kliknutím do hry zachytíš kurzor, Esc ho uvolní. |
| Shift | běh (ve vrtulníku klesání) |
| Mezerník | ruční brzda, skok, ve vrtulníku stoupání |
| F nebo E | nastoupit / vystoupit, ve směně MHD dveře |
| L | přepnout v autě dálková světla |
| O | otevřít nebo zavřít fotorežim (snímek lze uložit i přes menu na telefonu) |
| J | vzít rychlý rozvoz jídla nebo zrušit rozpracovanou zakázku |
| M | [mapa okolí hráče](docs/E27.md) (posun tažením, přiblížení kolečkem nebo dvěma prsty, vrstvy, rychlé kategorie, hledání míst a ulic, výběr cíle přes **Navigovat sem**; [E120](docs/E120.md)) |
| T v mapě | přenést se na vybrané místo, na ovladači stiskni pravou páčku (R3) |
| C | pěšky a v autě přepnout pohled za hráčem a shora, u ostatních vozidel změnit odstup |
| V nebo dvojklik do hry | srovnat směr a náklon kamery pěšky nebo v autě |
| H · R | klakson (pěšky zamávat, chodci, kteří tě vidí, zamávají zpět) · vrátit na silnici |
| F8 · F9 | v režimu `?debug` zobrazit kolize nebo otevřít měření výkonu |
| N · Esc | posunout čas o 3 hodiny · otevřít pauzu nebo se vrátit o jednu úroveň zpět |
| ⛶ · F11 | celá obrazovka; po kliknutí na **Hrát** se zapne sama (vypíná se v **Nastavení**), Esc ji ukončí |

Na telefonu určuje rychlost chůze vychýlení páčky. V poslední třetině její dráhy přejde postava plynule do běhu. [Ovládání pěšky a ukázka zatáčky](docs/E38.md)

Tlačítko **Kamera** na telefonu přepíná pohled stejně jako **C**. Přibližuješ nebo oddaluješ
dvěma prsty na herním obrazu. Hra si pamatuje volbu pohledu zvlášť pro chůzi a pro auto.
Při chůzi shora je sever nahoře. Běžný dům nebo část mostu zprůhlední, pokud tě zakryjí.
V tunelu, u některých složitějších staveb nebo po vypnutí efektu v **Nastavení** se kamera
podle potřeby vrátí za hráče. [Ukázky zprůhlednění](docs/E117.md)
[Ukázky a měření obou pohledů](docs/E115.md)

Na telefonu srovnáš kameru dvojitým klepnutím do herního obrazu. V **Nastavení** si můžeš
zvlášť upravit citlivost myši a dotyku a obrátit směr svislého pohledu.
[Ukázka srovnání kamery](docs/E116.md)

**Herní ovladač.** U ovladačů typu Xbox a PlayStation se standardním rozložením prohlížeče stiskni po připojení
tlačítko. V nabídce se pohybuješ křížem, **A / ✕** potvrzuje a **B / ○** se vrací zpět.
Levá páčka řídí pohyb a pravá kameru. Spouště dávkují plyn a brzdu nebo výšku letu.
**Y / △** přepíná pohled, stisk pravé páčky jej srovná a horní tlačítka mění odstup.
**View / Share nebo Create** otevře mapu a **Menu / Options** pauzu. Plné rozložení
najdeš ve hře v **Ovládání**. [Snímky, měření a zkouška ovladače](docs/E118.md)

Na dotykové obrazovce se objeví páčka a tlačítka. Telefon automaticky použije nižší grafickou
kvalitu. Na počítači ji lze zapnout parametrem `?quality=low`. Ve vyšší kvalitě zobrazí `?wet=1`
tlumené odlesky na mokré dlažbě v obou ukázkových lokalitách.

Od vzhledové zkoušky z listopadu 2026 má den silnější slunce, čitelné stíny a sytější omítky
a fasády už neodrážejí oblohu jako mléčný závoj. Původní světlo pro porovnání zapne parametr
`?vzhled=puvodni`. [Protokol vzhledové zkoušky](docs/vzhledova-zkouska.md)

Silnice mají od listopadu 2026 hladký podélný profil. Dřív kopírovaly trojúhelníky terénu,
takže auto v kopcích drncalo a terén místy prorůstal asfaltem. Terén pod vozovkou se profilu
přizpůsobí, okolí mostů a ručně upravená místa zůstávají beze změny. Původní silnice pro
porovnání zapne parametr `?silnice=puvodni`. [Rozbor, měření a snímky](docs/silnice.md)

Městské ulice mají od střední předvolby chodník s obrubníkem 10 cm nad asfaltem. Auto o obrubník
drcne a chodci chodí po chodníku. Na nízké předvolbě zůstává chodník v textuře země, parametr
`?chodniky=0` ho vypne i jinde. [Popis a snímky](docs/chodniky.md)

Rohy křižovatek a ostré ohyby silnic jsou zaoblené obloukem o poloměru 4–12 m podle šířky ulic,
obrubník i chodník ho obcházejí. Líc obrubníku je zkosený, takže při seříznutí zatáčky auto
přes obrubník přejede. Auta řízená hrou v rozích odbočují vpravo plynulejším obloukem podél
obrubníku. Ostré rohy pro porovnání vrátí `?rohy=0`. [Popis a snímky](docs/rohy.md)

Silnice jsou napříč skloněné podle svahu (nejvýš 4 %) a zatáčky mimo zástavbu jsou klopené
(nejvýš 6 %), aby v nich auto lépe drželo. Navazující silnice mají stejný sklon, takže
v křižovatkách méně drncá. Vodorovné silnice pro porovnání vrátí `?sklon=0`.
[Popis, měření a snímky](docs/sklon.md)

Silnice na hraně břehu (Anglické a Denisovo nábřeží, Mlýnské nábřeží, Karlovarská nad zatopeným
lomem a několik cest u vody) leží na ulici nad nábřežní zdí. Výškový model po 8 m tam zeď
rozmazal do svahu přes celou vozovku, takže Anglické nábřeží dřív leželo v jámě až 6 m pod
ulicí. Původní profil pro porovnání vrátí `?nabrezi=0`. [Rozbor a měření](docs/nabrezi.md)

Obraz za jízdy je klidnější a ostřejší. Jemné zrno asfaltu, omítek a dlažby se v dálce plynule
vytratí dřív, než by začalo blikat, a spáry cihel se nahradí jejich průměrnou tmavostí. Textury
země se v dálce filtrují ostřeji, nízká předvolba kreslí na počítači v plném rozlišení a vysoká
předvolba obraz po časovém vyhlazení mírně doostří. Tramvajový pás leží pod asfaltem ulice
a terén u okraje silnice už tak často nevystupuje nad asfalt. Původní obraz pro porovnání vrátí
`?obraz=puvodni`, samotné doostření vypne `?ostreni=0`. [Rozbor, měření a snímky](docs/obraz.md)

V **Nastavení** ukazuje **Rozlišení obrazu** počet pixelů, ve kterých se hra právě kreslí.
Ruční **Ultra** využije plné rozlišení herní plochy. Na Full HD monitoru přes celou obrazovku
je to 1920 × 1080 px. V ručních předvolbách můžeš zvlášť zapnout **Dynamické rozlišení**,
které sníží rozlišení při zátěži. Předvolba **Automaticky** ho používá průběžně.
[Ukázky a měření plného rozlišení](docs/E119.md)

Hráč i chodci mají stylizovanou postavu místo kvádrů: zaoblené tělo se svažujícími se rameny,
obličej, čtyři druhy účesů, dlaně s prsty a boty, víc odstínů pleti a vlasů. Jemné zastínění
v barvách postavy (podpaží, krk, vnitřní strana paží a stehen) vypne `?zastineni=0`. Postava se pohybuje přirozeněji: délka kroku odpovídá
rychlosti, při běhu se předkloní a pumpuje rukama, vestoje dýchá a rozhlíží se, ve skoku pokrčí
nohy, při pádu roztáhne ruce, po dopadu se přikrčí a ve vodě plave tempa. Pohyby se drží mezí
kloubů fyzikální postavy, takže pády a srážky fungují jako dřív. Původní postavu pro porovnání
vrátí `?postava=puvodni`. [Popis a snímky](docs/postava.md)

Od etapy E136 mají hráč i chodci postavy z Blenderu. Chodci jsou napůl muži a napůl ženy se sedmi
účesy, krátkým rukávem, košilí nebo halenkou s výstřihem, batohem a kšiltovkou. Hlavní postava nosí žlutou
rozepnutou bundu s tmavým tričkem. Tělo je jedna souvislá síť, která se v loktech, kolenou, ramenou a v pase
plynule ohýbá a při pádu se netrhá. `?modely=0` vrátí postavu z kódu. [Protokol E136](docs/E136.md)

Od etapy E137 mají postavy výraznější obličej a nové pohyby: čekající chodci střídají telefon, ruce v bok,
přešlapování a rozhlížení, reagují na auto, klakson a zamávání hráče. Hráč se při rozběhu předkloní,
při zastavení zabrzdí, na místě přešlapuje a umí zamávat. `?animace=puvodni` vrátí pohyby z E136.
[Protokol E137](docs/E137.md)

Od etapy E144 jsou hráč i chodci realističtí lidé z dat MakeHuman (CC0). Dvanáct typů těla (muži a ženy
25–75 let, 1,60–1,90 m) nosí oblečení, boty a vlasy navázané na tělo; podle typu se počítá kostra, pózy,
kolo, krabice pizzy, plavání i pády. Postavy mají jednu sdílenou texturu (atlas), světlo oblohy a stíny
domů a tři úrovně podrobnosti: podrobnou do 12 m, zjednodušenou do 40 m a nejjednodušší dál. Přepínače
v adrese: `?postava=stylizovana` (postavy E137 z Blenderu pro porovnání), `?postava=puvodni` (kvádry),
`?modely=0` (postava z kódu), `?textury-postav=0` (bez textury, atlas 375 kB se nestáhne),
`?stiny-postav=0` (postavy nepřijímají stíny) a `?urovne-postav=0` (všichni na zjednodušené úrovni).
Když se model nebo textura nestáhne, hra použije postavy E137, případně barvy bez textury.
[Protokol E144](docs/E144.md)

Od etapy E145 chodí po městě policisté z postav Microsoft Rocketbox (MIT): pěší hlídky po dvou
v centru, u hlavního nádraží a u služeben a policisté před služebnami. Počítají se do počtu chodců
předvolby. Při zatčení vystoupí policista z hlídky a dojde k hráči; scéna trvá nejvýš 4 s a výsledek
zatčení je stejný jako dřív. Profese mají vlastní atlas textur, který se stahuje až po startu hry
(telefon a nízká předvolba poloviční). Přepínače v adrese: `?profese=0` (bez profesí, hra jako E144),
`?profese=ukazka` (všechny profese v řadě před hrdinou) a `?zatykani=puvodni` (zatýkání bez scény).
[Protokol E145](docs/E145.md)

Od etapy E146 jsou ve městě pracovní místa s dělníky z modelů E145. Dělníci se počítají do chodců
předvolby (nejvýš 6 ve vysoké a ultra, 4 ve střední, 2 v nízké; s policisty nejvýš polovina chodců)
a objeví se jen mimo záběr kamery. Vybavení se kreslí jednou společnou sítí na místo, kužely, zábrany
a tabule jsou tělesa Jolt, která vznikají s dlaždicí. Nízká předvolba nemá výstražná světla ani stíny
vybavení. Přepínače v adrese: `?prace=0` (hra jako E145), `?prace=vzdy` (dělníci i mimo pracovní dobu)
a `?svetla-prace=0` (bez výstražných světel). [Protokol E146](docs/E146.md)

Od etapy E147 sedí ve vozech MHD řidiči z modelů E145 a ve všední dny dopoledne chodí pošťák. Řidiči se
nepočítají do chodců: nejvýš 8 ve vysoké a ultra a 4 ve střední předvolbě, přednost mají nejbližší vozy.
Do 30 m mají zjednodušenou podobu, do 75 m nejjednodušší a ve voze, kterým jedeš, podrobnou (nízká předvolba
jen při svezení a zjednodušenou). Sklo kabiny se kreslí samostatnou průhlednou sítí jen v plné podobě vozu,
stanoviště řidiče přidá nejvýš 300 trojúhelníků na vůz. Pošťák se počítá do chodců (s policisty a dělníky
nejvýš polovina) a objeví se mimo záběr. Přepínače v adrese: `?ridici=0` (vozy jako E146), `?postak=0`
(bez pošťáka) a `?postak=vzdy` (pošťák kdykoli); `?profese=0` vypne řidiče i pošťáka. [Protokol E147](docs/E147.md)

Hra ve výchozím nastavení používá aktuální čas v Plzni. V **Nastavení → Herní čas**
můžeš zadat konkrétní hodinu a minutu. Herní čas pak plyne stejným tempem jako skutečný
čas a při pauze stojí. **Použít aktuální čas v Plzni** obnoví živé hodiny. Po změně
času se podle něj připraví spoje MHD a odjezdy ze zastávek. Při návratu z pauzy živé
hodiny znovu ukážou čas v Plzni. Starší uložené hry použijí toto výchozí nastavení.
Nástup do směny přestaví čas na její odjezd. Změna času uprostřed směny ji po potvrzení
přeruší.

## Jak hru spustit u sebe

Na Macu ve Finderu dvakrát klikni na [Spustit hru.command](Spustit%20hru.command). Terminál
spustí místní server a hra se otevře na [localhost:5173](http://localhost:5173/). Terminál
nech při hraní otevřený. Soubor `index.html` otevřený z disku zobrazí pokyny ke spuštění.

### Spuštění z terminálu

Je potřeba [Node.js](https://nodejs.org) 20.19+ nebo 22.12+ (doporučená verze je 24 LTS,
uložená také v `.nvmrc`). Node.js 18 a 21 už nejsou podporované.

```bash
npm ci
```

```bash
npm run dev
```

Hra pak běží na adrese, kterou příkaz vypíše (obvykle http://localhost:5173).

**Na telefonu** připoj telefon i počítač ke stejné domácí Wi-Fi. Na počítači spusť hru
příkazem `npm run dev` podle postupu výše a nech terminál otevřený. Do prohlížeče
v telefonu opiš celou adresu z řádku **Network**, včetně čísla portu. Otoč telefon
na šířku a klepni na **Hrát**. Objeví se dotyková páčka a tlačítko mapy.
Spouštěč `Spustit hru.command` na Macu používá adresu dostupnou jen z toho Macu.

Verzi pro nasazení na web vytvoří:

```bash
npm run build
```

Výsledek je ve složce `dist/` – obyčejné statické soubory, které jde nahrát na jakýkoli hosting.

## Kontroly před odesláním změn

Příkazy pro ověření hry, měření výkonu a kontroly etap najdeš v [návodu pro vývoj](docs/vyvoj.md).

## Automatické kontroly

V záložce [Actions](https://github.com/JendaNDT/Grand-Tour-Pilsen/actions) otevři běh **Kontroly**.
Po každém nahrání změny GitHub spustí testy JavaScriptu, sestavení hry a testy datových nástrojů.
U pull requestu do `main` po nich následují základní zkoušky hry ve WebGPU. Najdeš je dole v pull
requestu pod názvy `rychle` a `prohlizec`. Zelená značka znamená, že kontrola prošla. U červené
značky otevři **Details** a rozbal krok, který selhal. Snímky a report prohlížeče jsou v části
**Artifacts** ke stažení sedm dní.

**Úplné testy** se od 9. 12. 2026 nespouštějí každou noc, jen ručně. Otevři **Actions → Úplné testy →
Run workflow**, vyber větev a potvrď. Výsledky WebGPU jsou rozdělené do čtyř částí. Čtyři zkoušky,
které dlouhodobě padaly, jsou vypnuté ([seznam a důvody](docs/oprava-uplnych-testu.md#vypnuté-zkoušky-rozhodnutí-autora-z-8-12-2026)).

**Ochrana hlavní větve** platí i pro správce. GitHub vyžaduje pull request a zelené kontroly
`rychle` a `prohlizec`. Pravidlo pro `main` najdeš v repozitáři v **Settings → Branches**.
[Postup na GitHubu](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/managing-a-branch-protection-rule)

## Odkud jsou data a jak je obnovit

Zdroje mapy a postup sestavení distribuovaných souborů popisuje [návod k obnově dat](docs/data.md).

## Zdroje a licence dat

- Názvy sídel, adresy a silniční síť pro regionální taxi pocházejí ze stávající herní mapy OpenStreetMap (ODbL). Umístění zákazníků a výběr přístupných stanovišť vytváří hra.

- Výdejní podniky, adresy a cyklistická síť rozvozu vycházejí z herního výřezu OpenStreetMap (ODbL). Přístupová místa jsou vypočtená v herním terénu. [Podklady a sestavení nabídky](docs/E69.md)

- Interiéry Tatry, tříčlánkové tramvaje, autobusu SOR a trolejbusu včetně sedadel, osvětlení, oken a průchozích měchů jsou vlastní tvorba projektu Grand Tour Pilsen. Využívají stávající karoserie a herní jízdní řád PMDP.

- Souřadnice stanovišť Pilsen Bike pocházejí z veřejného zdroje PMDP / Freebike ve formátu GBFS 3.0. Zdroj neuvádí vlastní licenci a specifikace pro tento případ uvádí CC0. Model elektrokola, označník a krabici na pizzu vytvořil projekt Grand Tour Pilsen. [Data stanovišť](https://pmdpbike.admin.freebike.com/api/gbfs/v30/station_information) · [Licencování ve specifikaci GBFS](https://github.com/MobilityData/gbfs/blob/v3.0/gbfs.md#system_informationjson)

- Herní stanoviště v Lobzích leží na pěší cestě podle stávající mapy OpenStreetMap (ODbL). Hrací plocha, kotouč a kroužek jsou vlastní grafika projektu Grand Tour Pilsen.
- Interiér bowlingu, dráha, kuželky, kulečníkový stůl, tágo i číslované plné a půlené koule jsou vlastní tvorba projektu. Přístup vychází z adresy v městském sportovním katalogu, herní mapy OpenStreetMap (ODbL) a terénu ČÚZK (CC BY 4.0). [Bowling U Papírny v katalogu města](https://sport.plzen.cz/Sportoviste/d/bowling-u-papirny)
- Pěší přístup a umístění zkušební trasy ve Škodalandu vycházejí z OpenStreetMap (ODbL) a terénu ČÚZK (CC BY 4.0). Značení, trasa a modely drah minigolfu, překážek, půjčovny, vlajek a míčku jsou vlastní tvorba projektu Grand Tour Pilsen. [Poloha a adresa areálu podle města](https://sport.plzen.eu/Sportoviste/d/skodaland-ceske-udoli)

- Venkovní místa návratu u služeben jsou vlastní herní úpravou adresních bodů © ČÚZK, RÚIAN ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)), a stávající mapy OpenStreetMap. Názvy a působení byly porovnány s veřejnými adresáři policie a měst. [Přehled podkladů](docs/E46.md)

- Dvojvěží, portály a kresba rozet kostela sv. Jana Nepomuckého jsou vlastní tvorba projektu podle dvou fotografií od autora hry a městského zaměření Plzně. [Nové pohledy z ulice a z vrtulníku](docs/E44.md)
- Exteriéry dvanácti dominant, kresba fasád, krytin a nápisů jsou vlastní tvorba projektu Grand Tour Pilsen. Vycházejí ze stávajícího zaměření Plzně 2024, půdorysů OpenStreetMap (ODbL) a terénu ČÚZK. [Fotografické předlohy jednotlivých modelů a snímky ze hry](docs/E43.md)

- Polohy sloupů, nástěnných, podhledových i převěsných lamp veřejného osvětlení v Plzni vycházejí z otevřených dat města Plzně – technické mapy sítě veřejného osvětlení [Světelná místa (SVSMP / Město Plzeň, 6. 10. 2026)](https://opendata.plzen.eu/dataset/gis-technicka-mapa-site-verejne-osvetleni-svetelna-mista-svetelna-mista), zveřejněných v katalogu otevřených dat města pro volné užití. Mimo Plzeň hra používá mapované sloupy OpenStreetMap (ODbL) a doplňuje osvětlení v zastavěném území obcí. [Ověření osvětlení (E41)](docs/E41.md) · [Skutečné polohy lamp v Plzni (E104)](docs/E104.md) · [Nástěnné a převěsné lampy (E105)](docs/E105.md)

Zelenobílý městský trolejbus je vlastní model projektu Grand Tour Pilsen. [Snímky z ulice a shora](docs/E39.md)

- Pěší trasa od muzea ke Strouze a poloha zastávkových zálivů vycházejí z místního výřezu dat přispěvatelů OpenStreetMap (ODbL). Stanoviště, spoje a směry využívají již distribuovaný jízdní řád PMDP.

- Přístřešek zastávky MHD je vlastní model projektu Grand Tour Pilsen (`public/models/street/pristresek-zastavky.glb`). Sestavuje ho skript [tools/blender/pristresek_zastavky.py](tools/blender/pristresek_zastavky.py) v programu [Blender](https://www.blender.org/) 5.3 (GPL; jen nástroj, do hry se nedistribuuje). Výšky kontrastních pruhů na skle vycházejí z vyhlášky 398/2009 Sb., příloha 3, bod 4.2. [Model, ověření a snímky (E133)](docs/E133.md)
- Hlavní věž katedrály sv. Bartoloměje je vlastní model projektu Grand Tour Pilsen (`public/models/landmarks/vez-katedraly.glb`), sestavený skriptem [tools/blender/vez_katedraly.py](tools/blender/vez_katedraly.py) v Blenderu 5.3. Rozměry pocházejí z městského 3D modelu Plzně (list `-128-128.bin`), barvy z vlastního atlasu katedrály. Tvary oken, vlysu, zábradlí a štítků jsou nakreslené podle fotografií z Wikimedia Commons: Lynx1211 a Isiwal (CC BY-SA 4.0), PatrikPaprika (dvě fotografie, CC BY-SA 3.0). Fotografie sloužily jen jako předloha a ve hře nejsou. [Model, ověření a snímky (E134)](docs/E134.md)
- Postavy hráče a chodců jsou vlastní model projektu Grand Tour Pilsen (`public/models/postavy.glb`), sestavený skriptem [tools/blender/postavy.py](tools/blender/postavy.py) v Blenderu 5.3. Tvar, účesy, oblečení i barvy jsou vlastní tvorba bez cizích předloh. [Model, ověření a snímky (E136)](docs/E136.md)
- Realistické postavy chodců a hráče vznikají v etapě E144 z dat MakeHuman pod licencí [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Základní síť těla, targety (věk, pohlaví, váha, svaly, proporce) a kostra MPFB2 pocházejí z balíčku [anny 0.6.2 (PyPI)](https://pypi.org/project/anny/0.6.2/). Zjednodušené sítě těl, oblečení, boty, vlasy, oči a textury kůže pocházejí z balíčku [ara3d-data 1.3.0 (npm)](https://www.npmjs.com/package/ara3d-data/v/1.3.0), který přebaluje systémová aktiva MakeHuman. [Oficiální prohlášení MakeHuman](https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md) v oddílu C uvádí: „The assets are defined as any data contributing to the graphical output of MakeHuman. This includes: The base mesh and proxies, Targets and modifiers, Textures, Clothes (any MHCLO-based asset), Poses and expressions. These assets have been released under CC0 1.0 Universal.“ CC0 nekryje ochranné známky, proto se logo a vodoznak MakeHuman z textur oblečení odstraňují. Z těchto dat skripty `tools/postavy_mh/` odvozují model `public/models/postavy-mh.glb` a atlas textur `public/textures/postavy/atlas.webp` s poloviční verzí `atlas-pul.webp` (rovněž CC0). Od kroku 11 etapy E144 jsou výchozími postavami hry. Kód balíčku anny, komunitní položky ani pohybová data z ara3d-data se nepoužijí. [Archivy, použité soubory a jejich otisky](tools/postavy-mh.json) · [Zadání E144](docs/codex/E144.md) · [Protokol E144](docs/E144.md)
- Policisté, dělníci a řidiči MHD (etapa E145) vycházejí z postav [Microsoft Rocketbox](https://github.com/microsoft/Microsoft-Rocketbox) pod licencí MIT (Copyright (c) 2020 Microsoft), připnutá revize [0943055](https://github.com/microsoft/Microsoft-Rocketbox/tree/0943055db6ec570bcef9f2c8b41c9e5467c808f9). Skripty `tools/postavy_rb/` z ní stahují jen hlavní FBX a barevné textury deseti postav profesí (ověřené sha256), převádějí je do klidové pózy hry, zjednodušují a z textur odstraňují nápisy, odznaky, nášivky a výložky. Výsledkem je model `public/models/postavy-profese.glb` a atlas `public/textures/postavy/atlas-profese.webp` s poloviční verzí `atlas-profese-pul.webp` (rovněž MIT). Plné znění licence je ve hře v souboru [`public/licence/rocketbox-mit.txt`](public/licence/rocketbox-mit.txt). Normálové mapy, lesk, textury pistole, mimika ani pohyby Rocketboxu se nepoužijí. Brašnu pošťáka vymodeloval skript projektu na tělech MakeHuman (CC0). [Soubory a otisky](tools/postavy-rb.json) · [Zadání E145](docs/codex/E145.md) · [Protokol E145](docs/E145.md)
- Pracovní místa (etapa E146): výkop, hlína, zábrany se světly, kužely, tabule „Práce na silnici“ a lopaty jsou vlastní tvorba projektu Grand Tour Pilsen v kódu hry. Piktogram tabule je nakreslený vlastním kódem podle vzhledu české značky A15, žádný obrázek se nepřebírá. Dělníci jsou postavy Rocketbox z E145 (MIT). [Zadání E146](docs/codex/E146.md) · [Protokol E146](docs/E146.md)
- Řidiči MHD a pošťák (etapa E147): stanoviště řidiče ve vozech MHD (sedačka, pult, volant a jízdní páka) a průhledné sklo kabiny jsou vlastní tvorba projektu Grand Tour Pilsen ve skriptu [tools/blender/mhd.py](tools/blender/mhd.py), model `public/models/mhd.glb`. Řidiči a řidičky jsou postavy Rocketbox z E145 (MIT), pošťák je postava MakeHuman (CC0) s brašnou projektu. [Zadání E147](docs/codex/E147.md) · [Protokol E147](docs/E147.md)
- Loď, presbytář, kaple a přístavky katedrály sv. Bartoloměje jsou vlastní model projektu Grand Tour Pilsen (`public/models/landmarks/lod-katedraly.glb`), sestavený skriptem [tools/blender/lod_katedraly.py](tools/blender/lod_katedraly.py) v Blenderu 5.3. Rozměry pocházejí z městského 3D modelu Plzně (list `-128-128.bin`), barvy z vlastního atlasu katedrály. Tvary oken, pilířů, fiál, předsíně a schodišťové věžičky jsou nakreslené podle fotografií z Wikimedia Commons: Adam Hauner, Barbora Červeňová, Lynx1211 a Txllxt TxllxT (CC BY-SA 4.0), Holyhell (dvě fotografie) a Jan Sokol (CC BY-SA 3.0). Fotografie sloužily jen jako předloha a ve hře nejsou. [Model, ověření a snímky (E135)](docs/E135.md)

- Zvuky motorů, pneumatik, nárazů, rozbíjení, klaksonu, dveří, šplouchnutí, sirény, MHD, města,
  deště, vody, vrtulníku, hamru a rozhraní jsou upravené
  nahrávky z [Freesound.org](https://freesound.org)
  pod licencemi CC0 a CC BY. Zvuky ničení z E142 (rozbité okno a světlo auta, prasklé sklo MHD,
  dopad odpadlého dílu, vzplanutí a hořící auto) jsou ze 14 nahrávek CC0 1.0: vestibule-door,
  eZZin, Greg_Surr, tonu.muzic, jc.sg, Sanderboah, Oldome, gettinsomegamesounds, SamsterBirdies,
  FFeller, Saladsounds, magnuswaker a florianreichelt. Skřípění a drhnutí plechu a promáčknutí MHD
  z E143 je z pěti nahrávek: Doctor_Jekyll „Metal Scraping.wav“ a Halleck „big metal side impact 3
  scraping“ (CC BY 4.0), deleted_user_2104797, dilsun a ingudios (CC0 1.0). Autory, názvy, odkazy a licence všech nahrávek uvádí
  [seznam zdrojů zvuků aut](public/audio/auta/zdroje.txt). Výběr a stažení s kontrolou licence
  zajišťují [nástroje E96 a E97](tools/zvuky/).
- Fyziku počítá [Jolt Physics 1.1.2](https://github.com/jrouwe/JoltPhysics.js) od Jorrita Rouweho ([licence MIT](https://github.com/jrouwe/JoltPhysics.js/blob/main/LICENSE)).
- Sedan, kombi, SUV, dodávka, sportovní kupé, pick-up a výbava taxislužby a policie jsou vlastní modely projektu. [Přehled aut ve hře](docs/E29.md)
- Osobní auta (Fabia II, sedan, kombi, SUV, dodávka, sportovní kupé, pick-up, taxi a policie) jsou od etapy E138 vlastní model projektu Grand Tour Pilsen (`public/models/auta.glb`), sestavený skriptem [tools/blender/auta.py](tools/blender/auta.py) v Blenderu 5.3. Tvary, světla, masky a disky jsou vlastní tvorba bez cizích předloh, bez značek a log výrobců. [Model, ověření a snímky (E138)](docs/E138.md)
- Vozy MHD (článková tramvaj 40T, Tatra T3R.PLF, autobus SOR NS 12 a trolejbus Škoda 26Tr) jsou od etapy E139 vlastní model projektu Grand Tour Pilsen (`public/models/mhd.glb`) včetně interiérů, sestavený skriptem [tools/blender/mhd.py](tools/blender/mhd.py) v Blenderu 5.3. Rozměry, dveře, sedadla a kola drží hodnoty dosavadních herních vozů. Tvary jsou vlastní kresba podle veřejných popisů a fotografií plzeňských vozů (Škoda Group, Plzeňské tramvaje, Wikimedia Commons), které sloužily jen jako předloha a ve hře nejsou. Barvy odpovídají laku PMDP, vozy nenesou loga, názvy výrobců ani evidenční čísla. [Model, ověření a snímky (E139)](docs/E139.md)
- Karoserie herní Fabie II, disky a animace kol jsou vlastní tvorbou projektu Grand Tour Pilsen. Tvarovou předlohou byl pětidveřový hatchback z roku 2007. [Příď a dveře před úpravou a po ní](docs/fabia/prid-a-dvere.md) · [Celý model ve hře](docs/E28.md) · [Fotografické srovnání generací výrobce](https://cdn.skoda-storyboard.com/2021/02/SKODA_FABIA_History.pdf)
- Tvar říčního dna je vlastní herní odhad podle vzdálenosti od břehu. Pro kontrolu výšky u Wilsonova mostu sloužil profil R19. [Povodňový model města Plzně](https://gis.plzen.eu/foto/pov_model/profily/PM_Psany_PP.pdf).

- Grafiku vykresluje [three.js 0.187.0](https://github.com/mrdoob/three.js/tree/r187),
  autoři three.js, [licence MIT](https://github.com/mrdoob/three.js/blob/r187/LICENSE).
- Skutečné počasí v Plzni (kód počasí a teplota po hodinách) pochází z [Open-Meteo.com](https://open-meteo.com/), licence [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Bezplatné rozhraní je jen pro nekomerční použití a omezuje volání na 10 000 denně ([podmínky](https://open-meteo.com/en/terms)). Data vycházejí z modelů národních meteorologických služeb. Při komerčním nasazení hry je potřeba placený plán.
- Barevné tabulky pro den, soumrak a noc jsou vlastní podklad hry. Generuje je
  [skript `build_luts.mjs`](tools/build_luts.mjs).
- Sestavení používá [picomatch](https://github.com/micromatch/picomatch), autor Jon
  Schlinkert, licence MIT. [Místní oprava 4.0.8-plzen.1](vendor/picomatch/README.md)
  vychází z verze 4.0.7 a odstraňuje zaseknutí při opakovaných vzorech hledání souborů.
- Nástroj pro měření kódu používá Acorn a acorn-walk pod licencí MIT.
  [Projekt Acorn](https://github.com/acornjs/acorn)
- Zápis zdrojového kódu sjednocuje Prettier pod licencí MIT.
  [Projekt Prettier](https://github.com/prettier/prettier)
- Kontrolu kódu zajišťuje ESLint s balíčky `@eslint/js` a `globals` pod licencí MIT.
  [ESLint](https://github.com/eslint/eslint) · [globals](https://github.com/sindresorhus/globals)

- Mapová data © [přispěvatelé OpenStreetMap](https://www.openstreetmap.org/copyright), licence ODbL. Ze stejného výřezu vzniká také síť cest pro cyklistickou navigaci. Povrch cest, chodníky po stranách ulic a druh pěšin pocházejí z výtahu OpenStreetMap Plzeňského kraje (download.openstreetmap.fr, ODbL). [Sestavení a pokrytí (E108)](docs/E108.md)
- Terén vychází z digitálního modelu reliéfu DMR 5G a výšky budov z rozdílu digitálního modelu
  povrchu DMP 1G a DMR 5G © [ČÚZK](https://www.cuzk.cz). Terén je pro hru zjednodušený na síť
  po 8 metrech, na vybraných dlaždicích po 4 metrech. Pod silnicemi je zarovnaný.
- Stromy mimo lesy (asi 377 000) stojí podle výšky nad zemí z rozdílu modelu povrchu z obrazové
  korelace DMP OK a modelu reliéfu DMR 5G © [ČÚZK](https://www.cuzk.cz) (CC BY 4.0) a podle zeleně
  v Ortofotu ČR. Stromy z OpenStreetMap dostaly změřenou výšku. [Stromy podle výšky (E113)](docs/E113.md) ·
  [Stromy z výšky šetrněji (E114)](docs/E114.md)
- Výšky podjezdů doplňuje model povrchu ČÚZK z obrazové korelace (DMP OK, CC BY 4.0). U lékařské fakulty jsme ověřili výškové body DTM Plzeňského kraje, U Planetária model 3D budov centra Plzně 2024 a v Koterově rozměry stavby od SUDOP Praha. [Zdroje a použitá měření](docs/E48.md)
- Letecké snímky otevřené krajiny a zástavby vycházejí z [Ortofota ČR © ČÚZK](https://atom.cuzk.gov.cz/ORTOFOTO/ORTOFOTO.xml),
  [licence CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Snímkování z roku 2025
  je převzorkované do herní mapy, oříznuté na otevřenou krajinu a zástavbu a barevně sjednocené.
  Ve městě slouží k rozlišení zahrad a trávníků od dvorů a zpevněných ploch.
  [Zeleň ve městě (E112)](docs/E112.md)
- Poloha vybraných dopravních značek, čar a přechodů vychází v Plzni také z otevřeného
  pasportu města. [Svislé značení](https://opendata.plzen.eu/public/opendata/detail/6) ·
  [Vodorovné značení](https://opendata.plzen.eu/public/opendata/detail/92)
- Denní rytmus aut na měřených úsecích vychází z odvozených hodinových profilů města Plzně.
  Pro další ulice a pro chodce hra používá odhad. [Dopravní detektory](https://opendata.plzen.eu/public/opendata/detail/160) ·
  [Hodinové profily PoliVisu](https://polivisuapi.plzen.eu/api/)

- Morový sloup před Císařským domem má vlastní model podle fotografie od autora hry. Půdorys a natočení pocházejí z OpenStreetMap (ODbL), zpracování kamene, zlacení a soch je vlastní tvorba projektu. [Sloup ve hře a zdroje](docs/E25/morovy-sloup.md)
- Katedrála sv. Bartoloměje stojí na měřeném modelu centra Plzně. Kresba pískovce, břidlice, měděné krytiny, oken a portálů, ciferníky a doplněné střešní detaily jsou vlastní tvorba projektu podle fotografií dodaných autorem hry. [Katedrála před úpravou a po ní](docs/E25/katedrala.md)
- Šafaříkovy a Křižíkovy sady a břehy Mlýnské strouhy navazují na park u muzea. Modely mobiliáře, soch, lávky a rostlin jsou vlastní. Geometrie parků, cest a mokřadů pochází z OpenStreetMap (ODbL), ortofoto ČÚZK (CC BY 4.0) sloužilo k porovnání. [Galerie a podklady](docs/E25/strouha.md)
- Smetanovy a Kopeckého sady od Velkého divadla k Západočeskému muzeu mají pět vlastních modelů vodních prvků, tři pomníky, zelené loubí, záhony a lavičky. Polohy vycházejí z OpenStreetMap (ODbL), zeleň z ortofota ČÚZK (CC BY 4.0). Výtvarnými předlohami byly katalog Sochy a města, městská encyklopedie, galerie v Chebu a dokumentace města Plzně. [Zdroje a osm pohledů před úpravou a po ní](docs/E25/smetanovy-sady.md)
- Historické budovy věznice Bory mají vlastní kresbu fasád, kupoli, lucernu a střechy křídel. Půdorysy vycházejí z herních dat OpenStreetMap (ODbL). Fotografie autora Aisano (CC BY-SA 3.0) a dvě letecké předlohy od autora hry sloužily k výtvarnému porovnání. [Snímky z ulice i vrtulníku a zdroje](docs/E25/bory.md)
- Na východní, jižní a západní straně náměstí Republiky má dalších 33 domů vlastní kresbu průčelí podle městského zaměření, adresního přehledu města a fotografií na Wikimedia Commons. Fotografické předlohy pořídili Honza Groh (CC BY-SA 3.0) a Txllxt TxllxT (CC BY-SA 4.0). [Porovnání a fotografické předlohy](docs/E25/stity-namesti.md)
- Šest jižních průčelí na severní straně náměstí Republiky stojí na zaměřených domech města Plzně. Herní kresba, římsy a vikýře jsou vlastní tvorba projektu. Fotografické předlohy poskytli autoři na Wikimedia Commons. [Autoři, licence, adresy a porovnání ve hře](docs/E25/severni-stity.md)
- Kašny Anděl, Chrtice a Velbloud na náměstí Republiky navrhl Ondřej Císler. Herní geometrie i voda jsou vlastní tvorba projektu podle autorových fotografických předloh. Polohy mís vycházejí z OpenStreetMap (ODbL), natočení z ortofota ČÚZK (CC BY 4.0) a výšky z popisu architektů. [Návrh kašen](https://aoc.archi/cs/projekt/20/tri-kasny-pro-namesti-republiky-v-plzni/description) · [Srovnání všech tří míst ve hře](docs/E25/kasny.md)
- Lochotínský pavilonek má půdorys podle [OpenStreetMap](https://www.openstreetmap.org/way/109759707) (ODbL). Model, kresba okenic, střechy a ohrazení terasy jsou vlastní tvorba projektu podle fotografií dodaných autorem hry. [Snímky před úpravou a po ní](docs/E25/lochotinsky-pavilonek.md)
- Kresba fasády Západočeského muzea, portál a otevřené střešní věžičky jsou vlastní tvorba projektu podle čtyř fotografií dodaných autorem hry. Půdorys a střechy vycházejí z městského 3D modelu. [Muzeum před úpravou a po ní](docs/E25/zapadoceske-muzeum.md)
- Průčelí plzeňské radnice, kresba sgrafit, ciferník, stupňovité štíty a měděná věžička jsou vlastní tvorba projektu podle fotografií dodaných autorem hry. Umístění, šířka průčelí a hřeben střechy vycházejí z městského 3D modelu. [Radnice před úpravou a po ní](docs/E25/radnice.md)
- Perforovaná stěna Nového divadla, kresba jeho fasád, prosklené chodby a betonová koule jsou vlastní tvorba projektu. Výšky a obrysy budov vycházejí z městského měření a půdorysy spojovacích chodeb z OpenStreetMap (ODbL). [Snímky Nového divadla ve hře](docs/E25/nove-divadlo.md)
- Fasády Velkého divadla, balustráda, střešní ozdoby a členění měděné střechy jsou vlastní tvorba projektu. Tvar budovy vychází z městského měření a část parkové terasy z půdorysu OpenStreetMap (ODbL). [Srovnání ze dvou stran](docs/E25/velke-divadlo.md)
- Fasády Velké synagogy a obou sousedních domů v sadech Pětatřicátníků, kupole, římsy a hvězdy jsou vlastní tvorba projektu Grand Tour Pilsen. Poloha budov vychází z měřeného modelu města. [Snímky ulice před a po úpravě](docs/E25/synagoga.md)
- Kresba průčelí hlavního nádraží, římsy, tabule, špice a materiál měděných kupolí jsou vlastní tvorba projektu Grand Tour Pilsen. Podkladem tvaru je měřený model města uvedený níže.
- Fotografické materiály fasád poskytla knihovna Poly Haven (CC0). Normály, drsnost a barva stěn se balí do atlasů spolu s pěti vlastními vzory střech. Projekt vytvořil také osm variant interiérů za okny. [Sedm materiálů a otisky](tools/facade-textures.json) · [Licence Poly Haven](https://polyhaven.com/license)
- Čtyři modely stromů a atlas jejich sezónních pohledů vznikají přímo z geometrie projektu. Druh olistění vychází ze značek OpenStreetMap pod licencí ODbL. [Převod značek](tools/build_tree_types.py) · [Vykreslení atlasu](tools/build_impostors.mjs)
- Detail trávy, hlíny, štěrku, brázd, písku a lesního listí používá fotografie a normálové mapy z knihovny Poly Haven pod licencí CC0. [Šest použitých materiálů a jejich otisky](tools/terrain-textures.json) · [Licence Poly Haven](https://polyhaven.com/license)
- Dlažba chodníků, náměstí a pěších zón (drobná mozaika, betonové dlaždice, žulové kostky, asfaltový chodník, mlat a hlína) používá fotografie a normálové mapy z knihovny Poly Haven pod licencí CC0. [Šest použitých materiálů a jejich otisky](tools/paving-textures.json) · [Licence Poly Haven](https://polyhaven.com/license)
- Měřené budovy centra, stavební objekty včetně mostů a jezů a profil lávky U Prazdroje vycházejí z dat města Plzně z roku 2024 od GEOREAL – Vybíral. Plochy jsou
  převedené do herních souřadnic a doplněné vlastními materiály. Hranice městských částí určují
  místní palety. [3D budovy centra Plzně](https://opendata.plzen.eu/public/opendata/detail/37) ·
  [Městské části](https://opendata.plzen.eu/public/opendata/detail/108)
  Město u sady 3D uvádí, že neobsahuje autorská díla a databáze nepodléhá autorskoprávní ochraně ani zvláštnímu právu pořizovatele. [Podmínky užití v katalogu města](https://opendata.plzen.eu/public/opendata/dataset/37)
- Obrysy tramvajových ostrůvků a osy nástupišť v Šumavské vycházejí z OpenStreetMap (ODbL). Dlažba před hlavní budovou používá profil z DMR 5G ČÚZK a rozměry podle OpenStreetMap. Oboustranné označníky, opěrné zdi a kovové sloupky jsou vlastní modely projektu. [Podklady a srovnání ve hře](docs/E25/nadrazi.md)
- Každé z 705 stanovišť jízdního řádu má oboustranný označník s názvem, číslem a linkami.
  U označníku se pěšímu hráči zobrazí odjezdy z daného stanoviště. Polohy, přístřešky
  a lavičky využívají místní výřez OpenStreetMap (© přispěvatelé, ODbL), čísla a linky
  přibalený jízdní řád PMDP. Modely a kresba tabulí jsou vlastní. [Ukázka v Koterově](docs/E40/koterov.jpg)
- Odjezdy tramvají, trolejbusů a autobusů vycházejí z GTFS Plzeňských městských dopravních podniků, a.s.
  Hra přiřazuje zastávky ke kolejím a silnicím OpenStreetMap a ořezává spoje na okraji herního území.
  [Jízdní řády PMDP](https://opendata.plzen.eu/public/opendata/detail/187) ·
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Vlastní model vodního hamru vychází z půdorysu OpenStreetMap, terénu ČÚZK a fotografií obnovy.
  [Národní památkový ústav](https://www.npu.cz/cs/generalni-reditelstvi-npu/inspirujte-se/70002-obnova-hamru-horejsi-lub-v-dobrivu)

Skutečné jsou půdorysy a výšky budov, tvar terénu, průběh ulic, linky a zastávky MHD, názvy ulic,
podniků a adresy. Barvy a okna domů jsou stylizované. Provoz a chodci jsou simulovaní. Výšky mostovek a podélný
profil Valíku jsou dopočítané z výškopisu. Ostatní křížení označená jako tunely používají
zjednodušený průběh po terénu.

Hra je nezávislý fanouškovský projekt, není oficiálním produktem města Plzně ani dopravního podniku.
Inspirací byl projekt [HrejBrno.cz](https://www.hrejbrno.cz/).

## Jak je hra postavená

[Architektura hry](docs/architektura.md) ukazuje cestu od načtení dat k běžícímu světu a kam přidat novou funkci. Minutový otisk chůze a jízdy a měření po rozdělení řízení hry najdeš v [protokolu E89](docs/E89.md). Dostupnost mapy, fotorežimu, nabídky a změny času při různých činnostech popisuje [protokol E92](docs/E92.md). Start, uložení mezi kartami a výsledky měření na Galaxy S24 Ultra popisuje [protokol E90](docs/E90.md). Šest míst s vlastními kolizemi sdílí rejstřík. Výsledky jejich porovnání uvádí [protokol E91](docs/E91.md). Rozdělení světa na samostatné části, shodu geometrie a měření po třech cestách po mapě popisuje [protokol E93](docs/E93.md).

Při jízdě a letu hra znovu používá paměť pro kolize a kresbu uzavírek. V Železniční fyzika při nasazení postaví dodávku do sklonu silnice. Měření včetně zkoušky na Galaxy S24 Ultra uvádí [protokol E94](docs/E94.md).

Výsledky úplné sady na hlavní větvi, měření obou vykreslovačů, průjezd Wilsonovým mostem na telefonu a stav všech deseti nálezů auditu shrnuje [převzetí E95](docs/E95.md).

- [Three.js 0.187.0](https://threejs.org) pro 3D grafiku (licence MIT), [Vite 8.4.0](https://vite.dev/) pro sestavení (licence MIT).
- `src/world/` – svět: načtení dat, terén a mosty, kolize, silniční síť, stavba 3D geometrie po dlaždicích.
- `src/entities/` – auta, chodci, tramvaje, vrtulník a jejich modely.
- `src/game/` – pravidla hry, kamera, ovládání, mapa, zakázky, zvuky.
