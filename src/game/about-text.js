import { BIKE_LICENSE } from './bike-stations.js';

const gamepadHelp = `
  <h4>Herní ovladač</h4>
  <p>Po připojení ovladače stiskni tlačítko. Hra používá standardní rozložení prohlížeče.</p>
  <table>
    <tr><th>Xbox · PlayStation</th><th>Funkce</th></tr>
    <tr><td>Levá a pravá páčka</td><td>levá řídí pohyb a zatáčení, pravá rozhlížení nebo míření na terče</td></tr>
    <tr><td>RT / LT · R2 / L2</td><td>plyn a brzda auta, kola a MHD, stoupání a klesání vrtulníku a ve fotorežimu</td></tr>
    <tr><td>A · ✕</td><td>potvrdit, nastoupit, vystoupit, obsloužit dveře či sedadlo nebo zahájit hod či úder</td></tr>
    <tr><td>B · ○</td><td>zpět na obrazovkách, odejít z minihry, pěšky skok, za jízdy ruční či nouzová brzda</td></tr>
    <tr><td>X / Y · □ / △</td><td>rychlý rozvoz / přepnout pohled, v mapě navigovat k výběru / vrátit mapu k hráči</td></tr>
    <tr><td>LB / RB · L1 / R1</td><td>oddálit / přiblížit kameru nebo mapu</td></tr>
    <tr><td>Stisk levé / pravé páčky</td><td>běh / srovnat kameru</td></tr>
    <tr><td>View / Menu · Share nebo Create / Options</td><td>mapa / pauza</td></tr>
    <tr><td>Směrový kříž</td><td>v nabídce výběr a změna hodnot, ve hře nahoru fotorežim, dolů návrat na silnici, vlevo dálková světla, vpravo klakson (pěšky zamávat)</td></tr>
  </table>
  <p>V mapě posuň střed levou páčkou. A nebo ✕ vybere místo a dalším stiskem k němu spustí navigaci.
  Stisk pravé páčky (R3) tě přenese na vybrané místo, pokud je přesun dostupný.
  Ve fotorežimu ukládá A nebo ✕ snímek a křížem vlevo a vpravo upravíš zaostření, pokud ho předvolba podporuje.
  V minigolfu, bowlingu a kulečníku nastavíš směr a sílu levou páčkou.</p>`;

export const helpHtml = ({ touch, debug }) =>
  touch
    ? `
  <h3>Ovládání na dotykové obrazovce</h3>
  <table>
    <tr><td>Páčka vlevo</td><td>chůze, zatáčení autem</td></tr>
    <tr><td>▲ / ▼</td><td>plyn / brzda a zpátečka (ve vrtulníku nahoru / dolů)</td></tr>
    <tr><td>⎵</td><td>ruční brzda, pěšky skok</td></tr>
    <tr><td>F</td><td>nastoupit / vystoupit, u sedadla si sednout nebo vstát, ve směně obsloužit dveře</td></tr>
    <tr><td>👋</td><td>pěšky zamávat (chodci, kteří tě vidí, zamávají zpět)</td></tr>
    <tr><td>✉</td><td>vzít rychlý rozvoz jídla nebo zrušit aktivní zakázku</td></tr>
    <tr><td>☰</td><td>pauza, zakázky a řízení linek MHD</td></tr>
    <tr><td>🗺</td><td>mapa okolí (přibliž dvěma prsty, vyber místo a klepni na Navigovat sem. U garáže klepni na Otevřít garáž)</td></tr>
    <tr><td>⛶</td><td>celá obrazovka (kde ji prohlížeč dovolí)</td></tr>
    <tr><td>Kamera</td><td>přepnout pohled za hráčem a shora pěšky nebo v autě</td></tr>
    <tr><td>Prsty na herním obrazu</td><td>jedním prstem otáčíš pohled za hráčem, dvěma prsty měníš vzdálenost</td></tr>
    <tr><td>Dvojité klepnutí do hry</td><td>srovnat směr a náklon kamery pěšky nebo v autě</td></tr>
  </table>
  <p>V Nastavení si můžeš upravit citlivost dotyku a obrátit směr svislého pohledu.</p>
  <p>V pohledu shora zprůhlední dům nebo část mostu, když tě zakryje. Efekt můžeš v Nastavení vypnout.</p>
  ${gamepadHelp}`
    : `
  <h3>Ovládání</h3>
  <table>
    <tr><td>W A S D / šipky</td><td>chůze, řízení auta</td></tr>
    <tr><td>Shift</td><td>běh (ve vrtulníku klesání)</td></tr>
    <tr><td>Mezerník</td><td>ruční brzda, pěšky skok, ve vrtulníku stoupání</td></tr>
    <tr><td>F nebo E</td><td>nastoupit / vystoupit, u sedadla si sednout nebo vstát, ve směně obsloužit dveře</td></tr>
    <tr><td>W · S · Mezerník</td><td>ve směně MHD plyn · brzda · nouzová brzda</td></tr>
    <tr><td>J</td><td>vzít rychlý rozvoz jídla nebo zrušit aktivní zakázku</td></tr>
    <tr><td>M</td><td>mapa okolí (přibliž kolečkem, vyber místo a potvrď Navigovat sem. U garáže vyber Otevřít garáž)</td></tr>
    <tr><td>T v mapě</td><td>přenést se na vybrané místo, pokud je přesun dostupný</td></tr>
    <tr><td>Myš</td><td>tažením otáčíš pohled za hráčem, kolečkem měníš vzdálenost. Při volném rozhlížení pěšky klikni do hry a otáčej myší. Esc uvolní kurzor.</td></tr>
    ${debug ? '<tr><td>F8 · F9</td><td>kolizní povrchy · panel měření výkonu</td></tr>' : ''}
    <tr><td>O</td><td>fotorežim · pohyb WASD, nahoru E, dolů Q, otáčení tažením</td></tr>
    <tr><td>C</td><td>pěšky a v autě přepnout pohled za hráčem a shora, u ostatních vozidel změnit odstup</td></tr>
    <tr><td>V nebo dvojklik do hry</td><td>srovnat směr a náklon kamery pěšky nebo v autě</td></tr>
    <tr><td>H · L · R</td><td>klakson (pěšky zamávat) · dálková světla · vrátit na silnici</td></tr>
    <tr><td>N · Esc</td><td>posunout čas o 3 hodiny · pauza se zakázkami a řízením linek MHD</td></tr>
    <tr><td>⛶ · F11</td><td>celá obrazovka (po kliknutí na Hrát se zapne sama, Esc ji ukončí)</td></tr>
  </table>
  <p>V Nastavení si můžeš upravit citlivost myši a obrátit směr svislého pohledu.</p>
  <p>V pohledu shora zprůhlední dům nebo část mostu, když tě zakryje. Efekt můžeš v Nastavení vypnout.</p>
  ${gamepadHelp}`;

export const aboutHtml = (meta, rendering, version) => `
  <h3>O hře</h3>
  <p>Grand Tour Pilsen · verze ${version}</p>
  <p>Otevřený svět postavený ze skutečných dat od Plzně přes Rokycany až do Dobříva. Najdeš v něm kopce a údolí řek,
  půdorysy a výšky budov, silnice a mosty, linky MHD, parky, restaurace i adresy.</p>
  <p>Co se dá dělat: chodit, půjčovat si auta, vozit se tramvají, trolejbusem i autobusem, létat vrtulníkem,
  rozvážet jídlo ze skutečných podniků, vozit zákazníky, koupit si vlastní auto, jet směnu řidiče MHD,
  objevovat památky, zahrát si minigolf nebo bowling, půjčit si sdílené elektrokolo a ujíždět policii.</p>
  <p>Na mostě tě u kraje zastaví zábradlí. Na historických kamenných mostech tě zachytí zídka.
  Po prudkém nárazu nebo pádu z výšky postava spadne a zase vstane. Fyzikální pády můžeš vypnout v nastavení.
  Když pěšky zamáváš, chodci, kteří tě vidí, zamávají zpět. Při klaksonu se leknou a před rychlým autem uskočí.</p>
  <h3>Zdroje dat</h3>
  <p>Místa návratu u služeben vznikla podle adresních bodů RÚIAN © ČÚZK
  (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>)
  a herní mapy OpenStreetMap. Názvy jsme ověřili v adresářích policie a měst.</p>
  <p>Grafiku vykresluje <a href="https://threejs.org" target="_blank" rel="noopener">three.js 0.187.0</a>
  (autoři three.js, licence <a href="https://github.com/mrdoob/three.js/blob/r187/LICENSE" target="_blank" rel="noopener">MIT</a>).
  Aktuální vykreslování: <strong>${rendering}</strong>.</p>
  <p>Fyziku počítá <a href="https://github.com/jrouwe/JoltPhysics.js" target="_blank" rel="noopener">Jolt Physics 1.1.2</a> (Jorrit Rouwe, licence MIT).</p>
  <p>Herní model pětidveřové Škody Fabia II, ostatní karoserie, výbava taxislužby a policie, pohyblivá kola aut a zelenobílý trolejbus jsou vlastní tvorbou projektu Grand Tour Pilsen. Předlohou Fabie je pětidveřový hatchback z roku 2007 podle <a href="https://cdn.skoda-storyboard.com/2021/02/SKODA_FABIA_History.pdf" target="_blank" rel="noopener">srovnání generací od výrobce</a>.</p>
  <p>Tvar říčního dna je vlastní herní odhad podle vzdálenosti od břehu.
  Výška dna u Wilsonova mostu byla porovnána s <a href="https://gis.plzen.eu/foto/pov_model/profily/PM_Psany_PP.pdf"
  target="_blank" rel="noopener">profilem R19 v povodňovém modelu města Plzně</a>.</p>
  <p>Sestavení hry používá picomatch od Jona Schlinkerta (licence
  <a href="https://github.com/micromatch/picomatch/blob/master/LICENSE" target="_blank" rel="noopener">MIT</a>)
  s místní opravou 4.0.8-plzen.1.</p>
  <p>Měření kódu při vývoji používá <a href="https://github.com/acornjs/acorn"
  target="_blank" rel="noopener">Acorn a acorn-walk</a> (licence MIT).</p>
  <p>Kód při vývoji kontroluje <a href="https://github.com/eslint/eslint" target="_blank" rel="noopener">ESLint a @eslint/js</a>
  se seznamy prostředí z balíčku <a href="https://github.com/sindresorhus/globals" target="_blank" rel="noopener">globals</a> (licence MIT).</p>
  <p>Zápis kódu sjednocuje <a href="https://github.com/prettier/prettier" target="_blank" rel="noopener">Prettier</a> (licence MIT).</p>
  <p>Mapová data © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">přispěvatelé OpenStreetMap</a>
  (licence ODbL). Z OpenStreetMap pocházejí i povrch cest a chodníky po stranách ulic. Terén vychází z digitálního modelu reliéfu DMR 5G, výšky budov z rozdílu modelu povrchu
  DMP 1G a DMR 5G © <a href="https://www.cuzk.gov.cz" target="_blank" rel="noopener">ČÚZK</a>. Stromy mimo lesy stojí podle
  výšky nad zemí z rozdílu modelu povrchu z obrazové korelace DMP OK a DMR 5G © ČÚZK (CC BY 4.0) a podle zeleně v ortofotu.</p>
  <p>Cyklistická navigace používá cesty, povolené směry a omezení z herního výřezu OpenStreetMap (ODbL).</p>
  <p>Trasa chodců od muzea ke Strouze a zastávkové zálivy vycházejí z OpenStreetMap (ODbL). Názvy, čísla stanovišť a linky na označnících vycházejí z jízdního řádu PMDP. Polohy sloupů veřejného osvětlení v Plzni vycházejí z otevřených dat města Plzně (<a href="https://opendata.plzen.eu/dataset/gis-technicka-mapa-site-verejne-osvetleni-svetelna-mista-svetelna-mista" target="_blank" rel="noopener">Světelná místa, SVSMP / Město Plzeň</a>), mimo Plzeň z OpenStreetMap (ODbL). Polohy a údaje o lavičkách a přístřešcích čerpáme z OpenStreetMap (ODbL). Modely vybavení a kresbu tabulí vytvořil projekt.</p>
  <p>Vstup ve Škodalandu vychází z herní mapy OpenStreetMap (ODbL) a terénu ČÚZK (CC BY 4.0).
  Název a adresu ověřuje <a href="https://sport.plzen.eu/Sportoviste/d/skodaland-ceske-udoli" target="_blank" rel="noopener">Sportovní Plzeň</a>.
  Zkušební trasa, její značení a dráhy minigolfu, překážky, půjčovna, míček a vlajky jsou vlastní tvorba projektu.</p>
  <p>Pěší cesta k hernímu stanovišti terčů v Lobzích vychází z mapy OpenStreetMap (ODbL). Hrací plochu, kotouč a kroužek vytvořil projekt Grand Tour Pilsen.</p>
  <p>Polohu bowlingu U Papírny uvádí <a href="https://sport.plzen.cz/Sportoviste/d/bowling-u-papirny" target="_blank" rel="noopener">Sportovní Plzeň</a>.
  Herní interiér, bowlingovou dráhu, kuželky, kulečníkový stůl, tágo i číslované plné a půlené koule vytvořil projekt Grand Tour Pilsen.</p>
  <p>Polohy stanovišť Pilsen Bike vycházejí z veřejného zdroje PMDP / Freebike ve formátu GBFS 3.0 (licence ${BIKE_LICENSE}). Herní stanoviště taxi, podniky, adresní body a spojení tras pro rozvoz vycházejí z herní mapy OpenStreetMap (ODbL). Modely elektrokola, označníku a krabice na pizzu jsou vlastní tvorba projektu.</p>
  <p>Skutečné počasí v Plzni (jasno, déšť, sníh, mlha, bouřka a teplota) čerpá hra z
  <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a>, data jsou pod licencí
  <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a> a pocházejí
  z modelů národních meteorologických služeb. Bezplatné rozhraní je jen pro nekomerční použití
  (<a href="https://open-meteo.com/en/terms" target="_blank" rel="noopener">podmínky</a>). Hra posílá jen pevné
  souřadnice Plzně, nic o hráči, a při výpadku sítě používá simulované počasí. V <strong>Nastavení</strong>
  jde skutečné počasí vypnout.</p>
  <p>Barevné tabulky pro den, soumrak a noc vznikly přímo pro tuto hru.</p>
  <p>Letecké snímky krajiny © ČÚZK. Podkladem je <a href="https://atom.cuzk.gov.cz/ORTOFOTO/ORTOFOTO.xml"
  target="_blank" rel="noopener">Ortofoto ČR</a> s licencí
  <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>.
  Ve městě slouží i k rozlišení zahrad a trávníků od dvorů a zpevněných ploch.</p>
  <p>Polohy značek, stop čar a přechodů v Plzni vycházejí také z otevřeného
  <a href="https://opendata.plzen.eu/public/opendata/detail/6" target="_blank" rel="noopener">pasportu svislého</a> a
  <a href="https://opendata.plzen.eu/public/opendata/detail/92" target="_blank" rel="noopener">vodorovného značení města Plzně</a>.</p>
  <p>Denní rytmus aut na měřených tazích vychází z historických
  <a href="https://opendata.plzen.eu/public/opendata/detail/160" target="_blank" rel="noopener">měření dopravních smyček města Plzně</a>
  a z <a href="https://polivisuapi.plzen.eu/api/" target="_blank" rel="noopener">hodinových profilů PoliVisu</a>.
  Pro ostatní ulice a pro chodce hra používá odhad.</p>
  <p>Interiéry Tatry, tříčlánkové tramvaje, autobusu SOR a trolejbusu včetně sedadel, osvětlení, oken a průchozích měchů jsou vlastní tvorba projektu Grand Tour Pilsen.</p>
  <p>Rozety, portály, zvonice a střechy kostela sv. Jana Nepomuckého vytvořil projekt Grand Tour Pilsen podle městského zaměření a dvou fotografií dodaných autorem hry.</p>
  <p>Modely dvanácti plzeňských dominant od Jubilejní brány po rozhlednu Chlum, včetně kreseb průčelí a střech, vytvořil projekt Grand Tour Pilsen podle fotografických předloh. Jejich tvary vycházejí z otevřeného městského zaměření Plzně a půdorysů OpenStreetMap (ODbL).</p>
  <p>Morový sloup na náměstí Republiky má půdorys z OpenStreetMap (ODbL). Sochy, kámen, zlacení i ohrazení vytvořil projekt Grand Tour Pilsen podle fotografie od autora hry a popisu Národního památkového ústavu.</p>
  <p>Sedm fotografických povrchů fasád poskytla knihovna <a href="https://polyhaven.com/license" target="_blank" rel="noopener">Poly Haven (CC0)</a>. Vzory střech vytvořil projekt Grand Tour Pilsen.</p>
  <p>Spodní silnice a nájezdy vycházejí z výškopisu a z novějšího
  <a href="https://ags.cuzk.gov.cz/arcgis2/rest/services/dmp/ImageServer" target="_blank" rel="noopener">modelu povrchu ČÚZK z leteckých snímků (CC BY 4.0)</a>.
  U fakulty byly porovnány výškové body DTM Plzeňského kraje, U Planetária model města Plzně
  a v Koterově zveřejněné rozměry lávky od projektantů SUDOP Praha.</p>
  <p>Polohy uličního vybavení vycházejí z dat přispěvatelů OpenStreetMap (ODbL). Z téže mapy vycházejí obrysy tramvajových ostrůvků a okraje přednádraží. Dlažba před hlavním vchodem sleduje výšky DMR 5G ČÚZK. Kresba průčelí nádraží, římsy, tabule, špice, materiál kupolí, opěrné zdi a sloupky jsou vlastní tvorba projektu Grand Tour Pilsen. Katedrála sv. Bartoloměje používá městské měření Plzně. Kresba kamene, krytin, gotických oken a portálů, věžní hodiny a střešní detaily jsou vlastní tvorba projektu. Severní průčelí náměstí Republiky, římsy a vikýře jsou vlastní kresba a model podle městského zaměření a fotografií z Wikimedia Commons (Sovicka169, Txllxt TxllxT a Alex Hauner, CC BY-SA 4.0, Honza Groh, CC BY-SA 3.0). Kašny na náměstí Republiky navrhl Ondřej Císler. Jejich herní modely a voda jsou vlastní tvorba projektu podle dodaných fotografií, údajů Aoc architekti, poloh OpenStreetMap (ODbL) a ortofota ČÚZK (CC BY 4.0). Lochotínský pavilonek má půdorys podle OpenStreetMap (ODbL). Fasáda, střechy a terasa se zábradlím jsou vlastní tvorba projektu podle autorových fotografických předloh. Západočeské muzeum vychází z městského měření. Kresba fasády, vstupní portál a střešní věžičky jsou vlastní tvorba projektu podle fotografií dodaných autorem hry. Radnice na náměstí Republiky vychází z městského 3D modelu Plzně. Sgrafita, radniční hodiny, štíty a věžička jsou vlastní tvorba projektu. U Nového divadla jsou perforovaná betonová stěna, kresba panelů a oken, prosklené spojovací chodby a koule na nádvoří vlastní tvorba projektu. Obrysy vycházejí z městského měření a OpenStreetMap (ODbL). Kresba fasád Velkého divadla, měděná střecha, balustráda a sochařské siluety jsou vlastní tvorba projektu. Na parkové terase navazuje půdorys OpenStreetMap (ODbL) na městské měření. Projekt nakreslil také fasády Velké synagogy a obou sousedních domů v sadech Pětatřicátníků a vytvořil kupole věží, římsy a hvězdy. Modely laviček, košů, stojanů, přístřešků, rozcestníku a číslovaných označníků vytvořil projekt Grand Tour Pilsen. Přístřešek zastávky, hlavní věž katedrály sv. Bartoloměje, zbytek katedrály (loď, presbytář, kaple a přístavky), postavy hráče a chodců, osobní auta a vozy MHD s interiéry jsou vlastní modely projektu sestavené skriptem v programu <a href="https://www.blender.org/" target="_blank" rel="noopener">Blender</a>. Blender slouží jen k jejich výrobě a není součástí hry. Věž má rozměry z městského měření Plzně, tvary oken, zábradlí a špice jsou nakreslené podle fotografií z Wikimedia Commons (Lynx1211 a Isiwal, CC BY-SA 4.0, PatrikPaprika, CC BY-SA 3.0). Loď, presbytář a kaple mají rozměry ze stejného měření, okna, pilíře, fiály a předsíň jsou nakreslené podle fotografií z Wikimedia Commons (Adam Hauner, Barbora Červeňová, Lynx1211 a Txllxt TxllxT, CC BY-SA 4.0, Holyhell a Jan Sokol, CC BY-SA 3.0).</p>
  <p>Realistické postavy chodců a hráče z etapy E144 vznikají z dat MakeHuman pod licencí
  <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener">CC0 1.0</a>.
  Základní síť těla, targety a kostra MPFB2 pocházejí z balíčku
  <a href="https://pypi.org/project/anny/0.6.2/" target="_blank" rel="noopener">anny 0.6.2</a>, zjednodušené sítě těl,
  oblečení, boty, vlasy, oči a kůže z balíčku
  <a href="https://www.npmjs.com/package/ara3d-data/v/1.3.0" target="_blank" rel="noopener">ara3d-data 1.3.0</a>,
  který přebaluje systémová aktiva MakeHuman. Podle
  <a href="https://github.com/makehumancommunity/makehuman/blob/master/LICENSE.md" target="_blank" rel="noopener">oficiálního prohlášení MakeHuman</a>
  jsou základní síť, proxy, targety, textury a oblečení uvolněné pod CC0 1.0. Logo a vodoznak MakeHuman se z textur
  odstraňují, protože CC0 nekryje ochranné známky.</p>
  <p>Policisté, dělníci a řidiči MHD z etapy E145 vycházejí z postav
  <a href="https://github.com/microsoft/Microsoft-Rocketbox" target="_blank" rel="noopener">Microsoft Rocketbox</a>
  (revize <a href="https://github.com/microsoft/Microsoft-Rocketbox/tree/0943055db6ec570bcef9f2c8b41c9e5467c808f9" target="_blank" rel="noopener">0943055</a>)
  pod licencí MIT, Copyright (c) 2020 Microsoft. <a href="licence/rocketbox-mit.txt" target="_blank" rel="noopener">Plné znění licence</a>
  je přiložené ke hře. Postavy jsou převedené do pózy hry a zjednodušené, z textur jsou odstraněné nápisy, odznaky,
  nášivky a výložky. Brašnu pošťáka vytvořil projekt.</p>
  <p>Pracovní místa z etapy E146 (výkop, hlína, zábrany s výstražnými světly, kužely, tabule „Práce na silnici“
  a lopaty dělníků) jsou vlastní tvorba projektu Grand Tour Pilsen v kódu hry. Piktogram tabule je nakreslený
  podle vzhledu české značky A15, žádný obrázek se nepřebírá.</p>
  <p>Stanoviště řidiče ve vozech MHD z etapy E147 (sedačka, pult, volant a jízdní páka) a průhledné sklo kabiny
  jsou vlastní tvorba projektu Grand Tour Pilsen ve skriptu modelu vozů.</p>
  <p>Východní sadový okruh až k Mlýnské strouze využívá geometrii OpenStreetMap (ODbL) a porovnání s ortofotem ČÚZK (CC BY 4.0). Loutky, lavičku, bustu, malované hlavy, terasu, lávku a pobřežní rostliny vymodeloval projekt podle městské dokumentace a katalogu Křížky a vetřelci.</p>
  <p>Modely pěti vodních prvků ve Smetanových a Kopeckého sadech, pomníků, loubí a výsadby vytvořil projekt. Polohy vycházejí z OpenStreetMap (ODbL), zeleň z ortofota ČÚZK (CC BY 4.0). Podobu děl zachycují katalog Sochy a města, městská encyklopedie, galerie v Chebu a dokumentace města Plzně.</p>
  <p>Historický exteriér věznice Bory je vlastní model a kresba projektu podle herních půdorysů OpenStreetMap (ODbL), dodaných leteckých pohledů a fotografie průčelí od autora Aisano (Wikimedia Commons, CC BY-SA 3.0).</p>
  <p>Štíty a kresba dalších 33 domů na náměstí Republiky jsou vlastní tvorba projektu podle městského 3D zaměření a adres z Encyklopedie dějin města Plzně. Fotografické předlohy na Wikimedia Commons pořídili Honza Groh (Jagro, CC BY-SA 3.0) a Txllxt TxllxT (CC BY-SA 4.0).</p>
  <p>Modely stromů a jejich sezónní vzhled vytvořil projekt Grand Tour Pilsen. Druh olistění vychází z dat přispěvatelů OpenStreetMap (ODbL).</p>
  <p>Detail povrchu terénu používá šest materiálů knihovny <a href="https://polyhaven.com/license" target="_blank" rel="noopener">Poly Haven (CC0)</a>. Dlažba chodníků, náměstí a pěších zón používá dalších šest materiálů téže knihovny (CC0).</p>
  <p>Čtyři mapové listy centra používají otevřená data
  <a href="https://opendata.plzen.eu/public/opendata/detail/37" target="_blank" rel="noopener">3D budov centra Plzně, 2024</a>
  (GEOREAL – Vybíral, město Plzeň). Ze stejné sady pocházejí modely zdí, pilířů a jezů, půdorysy mostů a výška lávky U Prazdroje. U této sady město uvádí volné užití bez autorskoprávní či databázové ochrany. Geometrie je převedená do herních souřadnic. Materiály v dalších
  čtvrtích využívají hranice <a href="https://opendata.plzen.eu/public/opendata/detail/108" target="_blank" rel="noopener">městských částí</a>.
  Model hamru
  vychází z mapy a fotografie obnovy zveřejněné
  <a href="https://www.npu.cz/cs/generalni-reditelstvi-npu/inspirujte-se/70002-obnova-hamru-horejsi-lub-v-dobrivu"
  target="_blank" rel="noopener">Národním památkovým ústavem</a>.</p>
  <p>Odjezdy tramvají, trolejbusů a autobusů vycházejí z GTFS
  <a href="https://opendata.plzen.eu/public/opendata/detail/187" target="_blank" rel="noopener">Plzeňských městských dopravních podniků, a.s.</a>
  (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>).
  Hra spojuje zastávky s trasami z OpenStreetMap, zkracuje trasy na hranici mapy a převádí kalendář k místnímu použití.</p>
  <p>Česká hlášení jsou syntetizovaná pro hru pomocí Piperu.
  <a href="${import.meta.env?.BASE_URL ?? './'}audio/zdroje.txt" target="_blank" rel="noopener">Autoři a licence zvukových podkladů</a>.</p>
  <p>Zvuky motorů, pneumatik, nárazů, rozbíjení, ničení aut a MHD, ohně, skřípění a drhnutí plechu, klaksonu, dveří, vozů MHD, sirény, města, deště, vody, vrtulníku, hamru, odměn a upozornění pocházejí z nahrávek na
  <a href="https://freesound.org" target="_blank" rel="noopener">Freesound.org</a>
  (<a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener">CC0</a> a
  <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY</a>), hra je upravila.
  <a href="${import.meta.env?.BASE_URL ?? './'}audio/auta/zdroje.txt" target="_blank" rel="noopener">Autoři a licence zvuků</a>.</p>
  <p>Datum mapových dat OpenStreetMap: ${
    meta.osmTimestamp
      ? `${new Date(meta.osmTimestamp).toLocaleString('cs-CZ', { timeZone: 'UTC' })} UTC`
      : 'u této starší datové sady není doloženo'
  }.</p>
  <p>Povrchy a okna budov jsou stylizované, názvy ulic, podniků a zastávek jsou skutečné.
  Hra je nezávislý fanouškovský projekt a není oficiálním produktem města ani dopravního podniku.</p>
  <p>Inspirováno projektem HrejBrno.cz.</p>`;
