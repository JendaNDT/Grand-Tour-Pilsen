# Grand Tour Pilsen – sestavené webové verze

Tato větev obsahuje jen sestavené hry pro GitHub Pages:

- [**Plná hra pro telefon a počítač**](https://jendandt.github.io/Grand-Tour-Pilsen/plna-hra/) – verze z revize `ab22777` (E148: živější jízda a přirozenější obraz – karoserie se naklání, ruční brzda vyvolá smyk, tráva auto brzdí, výraznější slunce, olistěné koruny stromů, hustší tráva a kresba asfaltu; srovnání s dřívějšími stromy a trávou zapnou adresy `plna-hra/?stromy=puvodni` a `plna-hra/?trava=puvodni`) (E146: 12 pracovních míst s dělníky) (E145: policisté a modely profesí) (E144: realistické postavy) (E143: skřípění plechu – auto otírající se o zeď, svodidlo, zábradlí, jiné auto nebo MHD skřípe, převrácený vrak a auto bez kola drhnou po silnici, promáčknuté MHD zazní plechem; ve zvukové zkušebně mají vlastní ovládání) (E142: zvuky ničení – rozbité okno a světlo, dopad odpadlého dílu, prasklé sklo MHD, vzplanutí a hořící vrak; ve zvukové zkušebně mají vlastní tlačítka) (E141: auta se při nárazu mačkají, ztrácejí díly, sklo praská a vypadává, světla zhasínají, kolo může upadnout a zničené auto kouří, hoří a zčerná, ale nevybuchne; autobusy, trolejbusy a tramvaje se promáčknou a ztratí zrcátko) (E140: trolejbus Škoda 26Tr se třemi dveřmi, koly a sedadly podle výkresu výrobce) (E139: hezčí tramvaje, Tatry, autobusy a trolejbusy z Blenderu včetně interiérů; srovnání s dřívějšími vozy zapne adresa `plna-hra/?mhd=puvodni`) (E133–E138: přístřešky zastávek, věž, loď a kaple katedrály sv. Bartoloměje, hlavní postava a chodci s obličejem a novými pohyby a hezčí auta; srovnání s dřívějšími auty zapne adresa `plna-hra/?auta=puvodni`) (E132: skutečné počasí v Plzni z Open-Meteo, v Nastavení jde přepnout na simulované nebo vždy jasno) (E126–E131: opravy přechodů, ovládání a regresí, volnější provoz, osobitější jízda aut a elektrokola, přehledné Nastavení se sekcemi, herní potvrzovací dialogy a mobilní HUD, rychlejší vykreslování v Ultra a menší hra, věrnější zvuk kol podle povrchu silnice, zasněžené památky a správná výška nočních světel lamp) (E120–E125: nová 2D mapa s ikonami a vrstvami, hledáním ulic, bohatou kartou místa a náhledem trasy, objevováním území, živými vozy MHD a policejními hlídkami, rychlým přesunem na objevená místa a leteckým podkladem z ortofota ČÚZK) (E115–E119: kamera shora, nastavení kamery, herní ovladač a plné rozlišení v Ultra) (etapy E106–E114: detail terénu, dlažba chodníků a náměstí, ostré pěšiny, chodníky podle mapy, zeleň ve městě podle leteckého snímku, hustší tráva u kamery a asi 377 000 stromů podle výškového modelu ČÚZK) se skutečnými polohami všech 23 114 stožárů lamp, barevnými objemovými mraky, slunečními paprsky, skutečnými zvuky a všemi aktivitami. Zvukovou zkušebnu otevře adresa `plna-hra/?zvuky`. Na telefonu otoč obrazovku na šířku a klepni na **Hrát**.
- [**Zkouška polohy telefonu**](https://jendandt.github.io/Grand-Tour-Pilsen/zkouska-polohy/) – verze z revize `e470e37`. Po vstupu do hry otevři pauzu a klepni na **Hrát tady a teď**.
- [**Zkouška kulečníku**](https://jendandt.github.io/Grand-Tour-Pilsen/zkouska-kulecniku/) – E63 z revize `c5255b2`. Na mapě vyhledej „kulečník“, vejdi do bowlingu U Papírny a zvol **Ke kulečníku**.
- **kořen** – webová verze z enginu Godot (adresář `godot/`, revize d868511 větve `godot/prestavba`),
- **`zkouska-vzhledu/`** – webová hra (three.js), revize `eb5d900` z větve `etapa/E62` s průchozími vozy na všech 51 linkách a kontrolou volného místa u dveří před výstupem.
  V hlavní nabídce zvol **Svézt se MHD** a vyber spoj. Zahrnuje také dřívější úpravy vzhledu
  (vydání 0.2.0 a nová postava hráče a chodců: oblé tělo se svažujícími se rameny, obličejem,
  účesy a dlaněmi, jemné zastínění, přirozenější chůze, běh, stání, skok, dopad a plavání). Obsahuje nové světlo, fasády, stromy, podrobnější auta, vyhlazené tramvaje, hladký profil silnic,
  chodníky s obrubníkem, zaoblené rohy křižovatek, příčný sklon silnic s klopenými zatáčkami,
  opravený nájezd na Wilsonův most, Anglické nábřeží zvednuté na úroveň ulice a klidnější, ostřejší
  obraz za jízdy (jemné vzory bez blikání, koleje v asfaltu ulice, terén pod okrajem silnice)
  a celou obrazovku (po kliknutí na Hrát, tlačítko ⛶).
  Původní vzhled pro srovnání zapne adresa `zkouska-vzhledu/?vzhled=puvodni`, původní silnice
  `zkouska-vzhledu/?silnice=puvodni`, chodníky jen v textuře `zkouska-vzhledu/?chodniky=0`, ostré rohy
  `zkouska-vzhledu/?rohy=0`, silnice vodorovné napříč `zkouska-vzhledu/?sklon=0`, nábřeží bez zvednutí
  `zkouska-vzhledu/?nabrezi=0` a obraz před opravou blikání a rozmazání `zkouska-vzhledu/?obraz=puvodni`
  (samotné doostření vypne `?ostreni=0`). Původní kvádrovou postavu vrátí
  `zkouska-vzhledu/?postava=puvodni`, zastínění postavy vypne `zkouska-vzhledu/?zastineni=0`. Panel pro měření výkonu zapne
  `zkouska-vzhledu/?debug&adapt=0&quality=low`. Popis změn je v `docs/vzhledova-zkouska.md`,
  `docs/auta-a-mhd.md`, `docs/silnice.md`, `docs/chodniky.md`, `docs/rohy.md`, `docs/sklon.md`,
  `docs/nabrezi.md`, `docs/obraz.md` a `docs/postava.md`.

Zdrojové kódy, návody a seznam zdrojů dat a licencí jsou v uvedených větvích, v souborech
`README.md` (část „Zdroje a licence dat“) a `godot/README.md`. Uvedení zdrojů je také ve hře
v menu **O hře**.
