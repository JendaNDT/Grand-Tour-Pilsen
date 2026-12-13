# Odkud jsou data a jak je obnovit

Hotová herní data jsou v repozitáři ve složce `public/data/` (asi 37 MB včetně jízdního řádu PMDP).
Měřené centrum se načítá po 256metrových dlaždicích z `public/detail/city/` (asi 15 MB celkem). Všechny soubory jsou připravené ke spuštění. Skripty ve složce `tools/` je umí vyrobit znovu z aktuálních zdrojů
(potřebují Python 3.10+ a balíčky z `tools/requirements.txt`):

```bash
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install -r tools/requirements.txt
```

Ve Windows se virtuální prostředí aktivuje příkazem `.venv\Scripts\activate`.

```bash
python3 tools/fetch_osm.py
```

```bash
python3 tools/fetch_dem.py
```

```bash
python3 tools/extract_osm.py
```

```bash
python3 tools/fetch_traffic.py
```

```bash
python3 tools/build_data.py
```

| Skript | Co dělá |
| --- | --- |
| `area.py` | jediné místo, kde je zadaný rozsah herního území (stačí změnit a spustit ostatní skripty) |
| `fetch_osm.py` | stáhne výřez OpenStreetMap pro Plzeňský kraj |
| `fetch_dem.py` | stáhne výškopis ČÚZK (povrch DMP 1G a terén DMR 5G) pro oblast Plzně |
| `fetch_orthophoto.py` | vybere mapové listy ČÚZK a při převodu eviduje jejich stažení a kontrolní součty |
| `build_orthophoto.py` | převede letecké snímky otevřené krajiny do herních bloků ve 2 m na pixel |
| `extract_osm.py` | vybere z výřezu jen oblast hry |
| `fetch_traffic.py` | stáhne otevřený pasport svislého a vodorovného značení města Plzně |
| `build_data.py` | spočítá výšky budov a vyrobí kompaktní soubory pro hru |
| `build_transit_network.py` | sestaví kompletní síť z GTFS PMDP a směrového grafu OSM a vykáže pokrytí |
| `build_timetable.py` | obnoví historický pilot E06 do surových dat a drží společný převod kalendáře |
| `build_traffic_profiles.py` | sestaví pracovní a víkendové hodinové profily z historických měření plzeňských smyček |
| `build_landscape.py` | porovná základní terén s výškopisem a sbalí vybrané dlaždice s hustší sítí |
| `build_heritage.py` | převede městské plochy SHP do herních souřadnic |
| `build_city.mjs` | sestaví měřené budovy do dlaždic a spáruje je s půdorysy OSM |
| `archive_release.py` | zabalí ověřené statické vydání a jeho zdrojový strom s kontrolními součty |
| `terrain.py` | pomocný modul: výšková síť terénu, zarovnání pod silnicemi, hladiny, výšky mostů |
| `osm_source.py` | ověření a přenos data OSM z hlavičky zdrojového PBF |
| `coordinates.py` | obousměrný převod mezi WGS 84 a herními metry |

Surová data (asi 2,2 GB pro výřez do Dobříva) se ukládají do `data-raw/`, která se do repozitáře nenahrává.

Pro sestavení do samostatné složky použij `python3 tools/build_data.py --output-dir data-raw/kandidat`.
Výškopis se opakovaně používá spolu se soubory `dmp.npy.json` a `dmr.npy.json`, které obsahují
rozsah, parametry exportu a kontrolní součet. `fetch_dem.py` obnoví starý nebo neplatný výškopis.
Při změně rozsahu spusť také `extract_osm.py` znovu. Postup obnovy ze stejných vstupů je
v [protokolu E01](E01.md). Výřez do Rokycan a průjezdy popisuje [protokol E02](E02.md).
Výřez do Dobříva, průjezdy a detaily terénu popisuje [protokol E03](E03.md).
Zdroje značení a pilot jízdy, MHD a chůze popisuje [protokol E04](E04.md). Referenční snímky,
zdroje geometrie a měření historických lokalit uvádí [protokol E05](E05.md).
[Rozšíření E05 na Plzeň](E05-mesto.md) popisuje sestavení všech čtyř listů centra a nové měření.
[Protokol E06](E06.md) popisuje herní kalendář, rozsah jízdního řádu a jeho obnovu.
[Protokol E08](E08.md) popisuje pokrytí celé sítě PMDP, výpočet tras, přestupy, okraj mapy a obnovu dat.
[Protokol E09](E09.md) popisuje zdroje zvuku v herním světě a obnovu českých hlášení.
[Protokol E10](E10.md) popisuje taxi, garáž, výplaty a trasu rozvozu k Boleváku.
[Protokol E11](E11.md) popisuje směny řidiče, jízdní rozpis a podmínky výplaty.
[Protokol E12](E12.md) uvádí obnovu vydání, závěrečné zkoušky, měření výkonu a známé odchylky.
[Protokol E07](E07.md) uvádí měřené směry, postup sestavení a porovnání provozu ve hře.
[Protokol krajiny](krajina.md) popisuje výběr jemnějšího terénu a kontrolu celé oblasti.
[Aktualizace z 17. listopadu 2026](aktualizace-2026-11-17/README.md) obsahuje rešerši modelů staveb a kontrolní snímky MHD a silnic.
[Navazující implementační plán](plan-presnost-a-vzhled.md) rozepisuje etapy E13–E26: vykreslování WebGPU, fyziku Jolt, ničitelné vybavení ulic, ortofoto, měřené stavby a mosty, nová grafika a tři podrobné úseky ulic.
[Zadání pro Codex](codex/README.md) obsahuje úplné zadání každé etapy, šablony zpráv a doporučené modely. Stálá pravidla pro AI agenty jsou v [AGENTS.md](../AGENTS.md).
[Katalog vylepšení fyziky a grafiky](fyzika-a-grafika.md) popisuje jednotlivá vylepšení a měření fyzikálních knihoven.
[Revize první verze plánu](revize-planu-presnost-a-vzhled.md) ověřuje výchozí údaje nad zdrojovými daty; její návrhy jsou zapracované do plánu.

Datum OSM se čte z položky `osmosis_replication_timestamp` přímo v hlavičce staženého PBF,
ukládá se do `extract.pkl` a odtud do `meta.json` jako `osmTimestamp` (UTC) se zdrojem
`osmTimestampSource: "pbf-header"`. Datum sestavení ani nově stažený stavový soubor ho
nenahrazují. PBF bez data nebo starší výřez bez této položky se odmítne; výřez je třeba
znovu vytvořit příkazem `python3 tools/extract_osm.py`.

Přiložená datová sada má `osmTimestamp: "2026-11-15T01:07:22Z"` a zdroj `"pbf-header"`; menu „O hře“
datum zobrazí. U starší sady bez data menu napíše, že datum není doloženo. Nové sestavení dat
musí obsahovat ověřené datum.

## Modely z Blenderu

Přístřešek zastávky (`public/models/street/pristresek-zastavky.glb`) sestavuje skript v Blenderu 5.3.
Model se mění úpravou měr nebo barev ve skriptu, ne ručně v souboru GLB. Po sestavení obnov otisky
příkazem `node tools/freeze_graphics.mjs`.

```bash
blender --background --python tools/blender/pristresek_zastavky.py -- --glb public/models/street/pristresek-zastavky.glb
```

Bez programu Blender stačí modul `bpy` stejné verze z PyPI (`pip install bpy==5.3.0`, Python 3.13) a příkaz
`python3.13 tools/blender/pristresek_zastavky.py --glb …`. Volba `--blend soubor.blend` uloží scénu k prohlédnutí
v Blenderu, `--nahledy složka` vykreslí čtyři náhledy. Stejný skript dává bit po bitu stejný soubor
v Blenderu na macOS i v Linuxu. Hlídá to `tests/test_pristresek_zastavky.py`, když je nastavená proměnná
`BLENDER` nebo `BLENDER_PYTHON`. [Protokol E133](E133.md)

Hlavní věž katedrály (`public/models/landmarks/vez-katedraly.glb`) sestavuje stejně skript
`tools/blender/vez_katedraly.py`. Model leží přímo v místních souřadnicích katedrály z `src/world/cathedral.js`
a každá ploška míří do atlasu `src/world/cathedral.svg`. Pro náhledy a scénu s okolní katedrálou se nejdřív
uloží měřená katedrála bez věže:

```bash
node tools/blender/katedrala_predloha.mjs data-raw/katedrala-bez-veze.obj
blender --background --python tools/blender/vez_katedraly.py -- --glb public/models/landmarks/vez-katedraly.glb \
  --nahledy data-raw/nahledy-veze --predloha data-raw/katedrala-bez-veze.obj --atlas data-raw/atlas-katedraly.png
```

Atlas v PNG vznikne vykreslením `cathedral.svg` (3 072 × 2 048 px), náhledy bez něj dostanou jednolitou
barvu kamene. Pevné pořadí bajtů zajišťuje společný modul `tools/blender/glb_kanon.py`, shodu hlídá
`tests/test_vez_katedraly.py`. [Protokol E134](E134.md)

Loď, presbytář, kaple a přístavky (`public/models/landmarks/lod-katedraly.glb`) sestavuje skript
`tools/blender/lod_katedraly.py` ve stejných souřadnicích. Díly společné s věží (pilíře, okna, římsy, zápis
atlasu) jsou v `tools/blender/katedrala_dily.py`. Náhledy ukážou loď spolu s věží z E134:

```bash
blender --background --python tools/blender/lod_katedraly.py -- --glb public/models/landmarks/lod-katedraly.glb \
  --nahledy data-raw/nahledy-lodi --vez public/models/landmarks/vez-katedraly.glb --atlas data-raw/atlas-katedraly.png
```

Volba `--blend data-raw/lod.blend` uloží scénu. Když se k náhledům přidá i `--predloha data-raw/katedrala-bez-veze.obj`,
náhledy i uložená scéna ukážou model přes měřenou katedrálu, takže jde v Blenderu porovnat s měřením.

Zeď s okny se po vyplnění kontroluje plochou a okno, které se nevejde mezi pilíře, sestavení zastaví.
Shodu bajtů hlídá `tests/test_lod_katedraly.py`. Hra kontroluje meze modelu v `src/world/cathedral-nave.js`.
[Protokol E135](E135.md)

Postavy chodců a hlavní postavy (`public/models/postavy.glb`) sestavuje skript `tools/blender/postavy.py`:

```bash
blender --background --python tools/blender/postavy.py -- --glb public/models/postavy.glb --nahledy data-raw/nahledy-postav
```

Soubor obsahuje 15 sítí: těla `muz`, `zena` a `hrdina`, osm účesů (`vlasy-…`), kšiltovku a batoh ve střihu
pro muže i ženu. Souřadnice jsou souřadnice postavy ve hře v klidové poloze fyzikální postavy. Každý vrchol
nese v první souřadnici textury barevnou skupinu a díl fyzikální postavy, ve druhé dvě kosti a váhu vedlejší
kosti. Hra z nich skládá postavu a barví ji paletou chodce (`src/entities/character-model.js`). Volba
`--nahledy` vykreslí čtyři pohledy na osm ukázkových postav, `--blend` uloží scénu. Shodu bajtů a rozpočet
trojúhelníků hlídá `tests/test_postavy.py`, tvar a váhy `tests/character-model.test.js`. [Protokol E136](E136.md)

Osobní auta (`public/models/auta.glb`) sestavuje skript `tools/blender/auta.py`:

```bash
blender --background --python tools/blender/auta.py -- --glb public/models/auta.glb --nahledy data-raw/nahledy-aut
```

Soubor obsahuje 32 sítí: pro sedm typů (`hatch`, `sedan`, `kombi`, `suv`, `van`, `sport`, `pickup`) karoserii
a kolo v plné a lehké úrovni (`{typ}-plna`, `{typ}-lehka-kolo` atd.) a doplňky `taxi-…` a `policie-…`.
Souřadnice jsou souřadnice vozu ve hře (x do strany, y nahoru, z k přídi, počátek na zemi uprostřed vozu),
kolo má vnější stranu k +x. Každý vrchol nese v souřadnici textury barevnou skupinu (lak, sklo, světla, disk…)
a díl poškození (karoserie, kapota, dveře, nárazníky, jejich vybavení, detail a směrovky) jako celá čísla
v 16 bitech. Rozměry typů jsou v tabulkách `ROZMERY` a `VZHLED` na začátku skriptu, tvary světel v `SVETLOMETY` a `KONCOVA`,
vzory disků v `DISKY`. Volba `--uroven lehka` ukáže v náhledech lehkou úroveň, `--pohledy 1-,4-0` vybere
jen některé náhledy. Shodu bajtů, rozměry a rozpočet hlídá `tests/test_auta.py`, skládání ve hře
`tests/car-model.test.js`. [Protokol E138](E138.md)

Vozy MHD (`public/models/mhd.glb`) sestavuje skript `tools/blender/mhd.py`:

```bash
blender --background --python tools/blender/mhd.py -- --glb public/models/mhd.glb --nahledy data-raw/nahledy-mhd
```

Soubor obsahuje 26 sítí: tři články tramvaje 40T (`tram-predni`, `tram-stredni`, `tram-zadni`), vůz Tatry
(`tatra`), autobus (`bus`) a trolejbus (`trolejbus`), každý v plné a lehké úrovni a s interiérem
(`{vuz}-plna`, `{vuz}-lehka`, `{vuz}-interier`), a křídla dveří čtyř stylů ve dvou úrovních
(`kridlo-{styl}-{uroven}`). Souřadnice jsou souřadnice článku nebo vozu ve hře (x do strany, y nahoru,
z dopředu, počátek na zemi pod středem), dveře pro nástup jsou na straně −x. Každý vrchol nese v souřadnici
textury barevnou skupinu (žlutá, červená, zelená, bílá, sklo, světla, sedadla…) a díl (karoserie, vnější
sklo a nástupní prostor, světla, interiér, okna, stropní světla). Rozměry vozů jsou v tabulkách `TRAM`,
`CLANKY`, `SILNICNI`, `BUS` a `TATRA`, tvary čel v `TRAM_CELO`, `BUS_CELO`, `BUS_ZAD` a `TATRA_CELO`,
interiéry v `INTERIERY`. Volba `--pohledy` vybere náhledy, `--uroven lehka` ukáže lehkou úroveň a `--vnitrek`
vykreslí pohledy zevnitř. Shodu bajtů, rozměry, dveře, kola, sedadla a podlahu hlídá `tests/test_mhd.py`,
skládání ve hře `tests/transit-model.test.js`. [Protokol E139](E139.md)

## Podklady postav MakeHuman

Realistické postavy z etapy E144 vycházejí ze dvou archivů s daty MakeHuman pod CC0 1.0: anny 0.6.2 z PyPI
a ara3d-data 1.3.0 z npm. Adresy archivů, jejich velikosti a otisky sha256 i seznam použitých souborů jsou
v `tools/postavy-mh.json`. Archivy stáhne a vybrané soubory rozbalí skript:

```bash
python3 -I tools/postavy_mh/stahni.py
```

Archivy (asi 135 MB) uloží do `data-raw/postavy-mh/zdroje/` a už stažený archiv znovu nestahuje. Velikost
a otisk obou archivů ověří dřív, než cokoli rozbalí. Archiv s nebezpečnou položkou (absolutní cesta, `..`,
odkaz, zařízení nebo soubor nad 64 MB) odmítne celý. Pak rozbalí jen soubory ze seznamu (asi 57 MB) do
`data-raw/postavy-mh/rozbaleno/` a u každého ověří otisk. Volba `--archiv anny=CESTA` použije místo stažení
místní kopii archivu a ověří ji stejně, `--jen anny` zpracuje jen jeden archiv. Rozbalené soubory kontroluje
`tests/test_postavy_mh_zdroje.py`. [Zadání E144](codex/E144.md)

Z rozbalených podkladů spočítá 12 typů těl chodců a tělo hrdiny podle tabulky `typy` v
`tools/postavy-mh.json` (pohlaví, věk, váha, svaly a výška) příkaz:

```bash
python3 -I tools/postavy_mh/sestav.py tela --data data-raw/postavy-mh/rozbaleno --cil data-raw/postavy-mh/mezi
```

Skript běží jen v Pythonu s numpy, bez Blenderu, a dva běhy na stejném stroji dají bajtově stejné
soubory. Čte jen soubory ze seznamu `soubory` v manifestu a každý před rozebráním ověří otiskem sha256.
Každé tělo přepózuje z A-pózy do klidové pózy hry, zmenší na cílovou výšku temene a postaví na zem mezi
kotníky. Do `data-raw/postavy-mh/mezi/` zapíše `tela-topologie.npz` (trojúhelníky, UV a váhy 11 dílů pro
tři zjednodušená těla), `telo-<typ>.npz` (tvar, póza, kostra a kvádry dílů typu) a `tela-zprava.json`
(výšky, klouby, odstup rukou od těla, kontroly a otisky vstupů). Výsledky kontroluje
`tests/test_postavy_mh_tela.py`.

Oblečení, boty, vlasy, oči a doplňky chodců (krok 4 etapy E144) vznikají ve dvou fázích. Tabulka
`polozky` v `tools/postavy-mh.json` určuje pro každý kus soubor podkladu, pohlaví, ostrovy UV se
skupinami barev, cílové počty trojúhelníků úrovní L0–L2 a boty k oblečení; u očí tři barvy duhovky
(textury `eyes_*.png`) a barvu pro každou z pěti duhovek hry. Tabulka `pravidla` určuje, ke kterým
účesům se smí kšiltovka a batoh, se kterým oblečením se batoh nenosí (volná bunda casualsuit05) a které
odstíny bundy casualsuit05 jsou zakázané (žlutá bunda hrdiny). První fáze běží jen v Pythonu s numpy:

```bash
python3 -I tools/postavy_mh/sestav.py kusy --data data-raw/postavy-mh/rozbaleno --cil data-raw/postavy-mh/mezi
```

Každý kus napasuje vzorcem mhclo na referenční tělo pohlaví (M2, Z2) a přepózuje ho do klidové pózy.
Postaví kšiltovku a batoh jako v E137 a telefon v soustavě dlaně. Do složky `mezi/` zapíše
`zdroj-<kus>.npz`, `doplnek-<kus>.npz`, `telefon.npz`, `obalka-telo-<pohlaví>.npz` a plán pro Blender
`kusy-plan.json` s otisky vstupů. Druhá fáze potřebuje Python s modulem bpy 5.3.0
(`pip install bpy==5.3.0`):

```bash
python3 -I tools/postavy_mh/sestav.py urovne --bpy-python CESTA/K/PYTHONU/S/BPY \
  --nahledy data-raw/kandidat/nahledy
```

Spustí `tools/blender/postavy_mh_urovne.py`. Ten zjednoduší kusy na cíle úrovní, postaví neprůhledné
skořápky vlasů L1 a L2 a pro každé oblečení s jeho botami vodotěsnou obálku L2 (nejvýš 700 trojúhelníků).
Výsledky uloží do `bpy-<kus>.npz` s otiskem vstupů, textu skriptu a jeho parametrů (verze bpy, odstupy
skořápek a obálky); dva běhy dají bajtově stejné soubory. Pak sestav.py ověří otisk (výsledek Blenderu ze
starých vstupů, jiného skriptu nebo jiných parametrů odmítne), otočí trojúhelníky oblečení, bot a očí
lícem ven a každou úroveň naváže na trojúhelníky L0 proxy referenčního těla
(`p = a + u·e1 + v·e2 + dt·t + db·b + dn·n`). Kšiltovku L2 postaví znovu nad skořápkami vlasů L2. Nohavice odsune od bot stejné
úrovně, oblečení a boty L1 nad tělo L1 všech typů, látku pod rukama stáhne pod ruce a popruhy batohu
zvedne nad látku všech oblečení, se kterými se batoh nosí. Spočítá bitové masky skrytého těla: kandidáty
určí na referenčním těle (DeleteVerts a těžiště trojúhelníku pod kusem). Látku nad kandidáty odsune
nejméně 1 mm nad tělo stejné úrovně u všech typů (kolena v legínách, boky, podpaží; nejvýš o 12 mm na L0
a 6 mm na L1), aby vrácené trojúhelníky neprostupovaly látkou. Kandidáty ověří paprsky ze 128 směrů
na všech typech pohlaví (od pohledu shora po pohled mírně zespodu, pixel 4 mm na L0 a 12 mm na L1, kde je
L1 vidět od 12 m). Trojúhelník se vrátí do kreslení (počet `vraceno_overenim` ve zprávě), když by po jeho
skrytí byla odněkud vidět díra, rub látky (vnitřek rukávu) nebo látka víc než 2 cm za ním. Skrytý zůstane
jen bod prostrčený látkou, pod kterým látka leží; tělo za okrajem látky (pod lemem rukávu) se za průnik
nepočítá. Oblečení nese také masku svých bot (`L0_skryti_bot`, `L1_skryti_bot` v `kus-<kus>.npz`): lem
vysoké ponožky uvnitř nohavice, ověřený stejně. Tytéž boty se nosí i ke kraťasům a sukni, proto maska
patří oblečení a skládání chodce ji musí použít. Spočítá kontroly. Zapíše `kus-<kus>.npz` a
`kusy-zprava.json`: počty trojúhelníků, převrácené UV, vazbu proti přesnému napasování na všech typech,
paprsky L1 a L2 proti L0 (neshoda kusů, prosvítání kůže, obrys těla), nejhorší podobu, díry po maskách
(pixely 28 pravoúhlých pohledů, kde je bez masek vidět tělo nebo boty a s maskami nic, rub látky nebo
látka o víc než 2 cm dál; zvlášť 16 pohledů zespodu a počet pixelů uznaných za průnik), kůži skrz látku
(pixely, kde je vidět vrácený trojúhelník těla a do 15 mm za ním líc látky), boty prosvítající nohavicí (paprsek nad lemem nohavice, který trefí botu a
látku má do 15 mm za ní), průniky doplňků s vlasy a s oblečením, ruce v kalhotách, tělo skrz oblečení a
tuhost batohu. Dva běhy druhé fáze dají bajtově stejné soubory. Volba `--bez-blenderu` použije už uložené
`bpy-*.npz`. Volba `--nahledy` vykreslí v Blenderu náhledy chodců `chodci-*.jpg`: muže a ženy zepředu, z
boku a zezadu a srovnání L0, L1 a L2 ze 3, 12 a 40 m. Textury ara3d se před dekódováním ověří otiskem.
Výsledky kontroluje `tests/test_postavy_mh_kusy.py`. Testy s daty a s bpy se bez podkladů přeskočí.
Kusy, úrovně i hlavní postava (`sestav.py hrdina`, `tests/test_postavy_mh_hrdina.py`) zapisují otisk vstupů
(kód sestavení, manifest bez části `atlas`, výsledky kroku 3 a u úrovní výsledky první fáze). Testy z dat
čtou hotové výsledky v `data-raw/postavy-mh/mezi/` a při neshodě otisku se přeskočí s pokynem, který
podpříkaz spustit znovu. Opakovatelnost (celé sestavení dvakrát, přes hodinu) se spouští jen s proměnnou
prostředí `POSTAVY_MH_PLNE=1`.

### Atlas a model realistických postav

Z mezivýsledků v `data-raw/postavy-mh/mezi/` vznikne kandidát v `data-raw/kandidat/`:

```bash
python3 -I tools/postavy_mh/sestav.py kandidat     # nebo zvlášť: sestav.py atlas, sestav.py glb
python3 -I tools/postavy_mh/sestav.py prevzit      # rozdíly proti public/
python3 -I tools/postavy_mh/sestav.py prevzit --prevzit
```

`atlas` (tools/postavy_mh/atlas.py) složí všechny textury do jednoho atlasu 2048 × 2048: čtyři kůže (muž
a žena, mladá a starší), oblečení, boty, vlasy, tři barvy očí, vyhlazenou košili hlavní postavy a malý
neutrální obdélník pro sítě bez textury. Výřezy podle obalů ostrovů UV mají okraj 16 px rozlitý z obsahu
(8 px v polovičním atlasu) a mezeru 4 px. Hustota (kůže 1, oblečení 0,75, vlasy 0,65, boty 0,5, oči 0,3)
se zvětšuje, dokud se obsah vejde do horních 85 % výšky; spodní pás (nejméně 15 %) zůstane neutrálně šedý
pro etapu E145. Kódování: barvené ostrovy nesou šedý detail s průměrem 128 v každé barevné skupině (barva
= atlas × barva vrcholu × 2), kůže poměr lineární barvy k průměru kůže × 0,5, oči skutečnou barvu; alfa je
255 kromě vlasů. Loga (obdélníky v části `atlas.loga` manifestu: casualsuit04, casualsuit06,
female_casualsuit01, female_casualsuit02 a jazyk a fajfka bot shoes06) se zakryjí výplní z okolní látky.
Obočí a linka řas se zapečou do kůže, temeno pod vlasy dostane neutrální hodnotu, takže tam prosvítá barva
vlasů z vrcholů. Zapíše `atlas.webp` (kvalita 90, nejvýš 900 kB), `atlas-pul.webp` (poloviční, stejné UV,
nejvýš 300 kB), `atlas-rozvrzeni.json` a náhled `nahledy/atlas.jpg`.

`glb` (tools/postavy_mh/glb.py) zapíše `postavy-mh.glb` (nejvýš 2,2 MB) a `postavy-mh-zprava.json`:
topologie těl, tvary 12 typů, vázané kusy L0–L2, hlavní postavu ve variantách tričko (`hrdina-L0|L1|L2`)
a košile (`hrdina-kosile-L0|L1|L2`) a telefon. Formát (kvantizace, váhy se součtem 255, extras) popisuje
hlavička glb.py a [zadání E144](codex/E144.md). Stejné vstupy dají bajtově stejný soubor.

`prevzit --prevzit` (tools/postavy_mh/prevezmi.py) zkopíruje kandidáta do `public/models/postavy-mh.glb`,
`public/textures/postavy/atlas.webp` a `atlas-pul.webp` a spustí `node tools/freeze_graphics.mjs`, který
obnoví otisky v `public/graphics-manifest.json`. Kontroluje `tests/test_postavy_mh_atlas.py`: syntetické
testy běží v CI bez dat, testy kandidáta se bez něj přeskočí.

Od kroku 11 etapy E144 jsou realistické postavy výchozí (do kroku 10 jen s `?postava=realisticka`).
`?postava=stylizovana` vrátí model E137 a nový model nestáhne, `?postava=puvodni` kvádry, `?modely=0`
postavu z kódu. Model E137 se ve výchozí hře stahuje dál jako náhrada. Čte ho `src/entities/character-mh.js` (podoby chodců, kontrola souboru a skládání sítí); když
chybí nebo neprojde kontrolou otisku a obsahu, nastoupí model E137. Zlaté vzorky pro test skládání v Node
(`tests/fixtures/postavy-mh-vzorky.json`, pár vrcholů z každé sítě, CC0) zapíše po změně modelu
`python3 -I tools/postavy_mh/vzorky_hry.py`; volba `--kontrola` jen ověří, že k modelu patří.

Realistické postavy kreslí materiál `src/entities/character-material.js` (E144, krok 9): barva = atlas ×
barva vrcholu (sRGB převedená na lineární) × 2 × kalibrace jasu, drsnost z alfy barvy vrcholu, světlo oblohy
a stíny domů. Atlas se stahuje souběžně se startem přes kontrolu otisku v `public/graphics-manifest.json`:
plný (`atlas.webp`) pro ultra, vysokou a střední předvolbu na počítači, poloviční (`atlas-pul.webp`) pro
střední na telefonu a pro nízkou. Do načtení a při chybě mají postavy jen barvy palety. Přepínače adresy:

- `?textury-postav=0` atlas nestáhne, postavy mají jen barvy palety a nepoužijí úroveň L0,
- `?stiny-postav=0` vypne příjem stínů na postavách (stín dál vrhají).
- `?urovne-postav=0` vypne úrovně podrobnosti, všichni mají L1.

Úrovně podrobnosti (E144, krok 10, `src/entities/character-lod.js`): jednou za 4 snímky se podle
vzdálenosti od kamery vybere L0 (pod 12 m, zpět na L1 nad 15 m), L1 (pod 40 m, zpět na L2 nad 48 m)
nebo L2. Nejbližší postavy mají přednost, stropy L0/L1 jsou ultra 4/16, vysoká 4/12, střední 2/8 a
nízká 0/4; hrdina má L0 (v nízké L1) a do stropů se nepočítá. L0 je jen s načteným atlasem. L1 a L2
všech podob se složí při instalaci modelu, L0 až při prvním přiblížení (nejvýš jedna síť za snímek,
mezipaměť 8/8/4/0 sítí); do jejího složení zůstane postava na L1. L2 kreslí materiál L1 bez textury
(UV v neutrálním poli atlasu) a nevrhá stín.
