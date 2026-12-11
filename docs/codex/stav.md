# Stav etapy E141 · Ničení aut a MHD

Zadání: [E141](E141.md). Větev: `claude/pensive-mccarthy-s9gyvl`.

## Hotovo

- **Krok 1:** zadání a rozbor. Změřený dnešní stav (Fabia do zaparkovaného sedanu ve 43, 72 a 90 km/h):
  zdraví 67 %, kapota 0,75, přední nárazník 0,13, nic neodpadlo. Snímek `docs/E141/hra-naraz-pred.jpg`.

- **Krok 2:** zmačkání karoserie v `damage.js`: hloubka 3 cm na 1 m/s nad 2 m/s (strop 0,85 m v zónách,
  0,22 m kabina, 0,3 m střecha), činitel vrás 0,7 až 1,3 (užší než 0,55 až 1,45 v zadání, aby největší
  zmačkání v 56 km/h zůstalo v rozsahu NCAP), poškození všech dílů v dosahu, zdraví −(v − 3) · 3.
  Zkušební scéna: po 43, 72 a 90 km/h zdraví 46 %, přední nárazník utržen, kapota 0,92.
  Upraven test `physics-vehicle` (náraz do zdi v 54 km/h: zdraví 45 až 75 místo 65 až 90).

- **Krok 3:** v `auta.py` nové díly víko kufru (ne u pickupu) a levé a pravé zrcátko, každý se svou výbavou;
  `auta.glb` 691 032 B. Sklo praská podle zmačkání i nárazové vlny (atribut `aCrack`, čáry v materiálu
  skel), tvrzené sklo vypadne při 12 cm, čelní vrstvené při 30 cm, s utrženými dveřmi a víkem i jejich okna.
  Lampa posunutá o víc než 6 cm zhasne; bez obou předních světel auto v noci nesvítí. Střepy jdou do částic.
  Upraveny testy `car-model` (boční náraz 31 m/s utrhne dveře i zrcátko a rozbije okno; pickup nemá víko)
  a `test_auta.py` (víko se ověřuje šířkou, ne počtem vrcholů).

- **Krok 4:** upadlé kolo. Kolo upadne, když se plech do 0,6 m od jeho středu zmačká o víc než 0,6 m
  (zadání říkalo 0,35 m, ale pak by kolo upadlo po jediném nárazu rohem ve 43 km/h; teď po nárazu rohem
  v 72 km/h nebo po dvou slabších, náraz doprostřed boku ani čelní náraz do zdi v 56 km/h kolo neutrhne).
  Kolo zmizí a odletí jako úlomek, kolo Jolt dostane poloměr náboje 0,12 m a třetinu tření, roh tlačí
  dolů síla desetiny váhy (těžiště Jolt je přesně uprostřed, auto by jinak stálo na třech kolech).
  Auto si sedne na roh (náklon asi 7°), ztratí 30 % výkonu a táhne k chybějícímu kolu. Stav kol se
  ukládá s ostatními díly a oprava kola vrátí. Nové testy v `car-damage` a `physics-vehicle`.

- **Krok 5:** vrak (`src/entities/wreck.js`). Auto se zdravím 0 % 8 s hustě a černě kouří, 45 s hoří
  (nové částice `fire` svítí nad běžný jas, `smokeDark`), pak minutu doutná a vychladne. Když začne hořet,
  rozbijí se všechna okna a hráč v autě dostane zprávu „Auto hoří! Rychle vystup.“ Lak během hoření
  zčerná do sazí s rezavými skvrnami a zmatní (stejně v nízké předvolbě). Ohořelost se ukládá s díly
  (`damage.burn`), uložený vrak znovu nevzplane, auto pod vodou nehoří. Kouř i oheň vypne volba „Částice“.

- **Krok 6:** poškození MHD (`src/entities/transit-damage.js`). Nárazem auta se plech vozu MHD promáčkne
  do poloviny hloubky auta (nejvýš 25 cm), sklo v okolí popraská (zmatní), zrcátko odpadne asi od 30 km/h,
  plastový kryt nárazníku po nárazu kolem 85 km/h nebo po dvou nárazech v 50 km/h. Vůz dál jede. V `mhd.py` nové díly
  `zrcatka` a `kryt-narazniku` (autobusy a trolejbusy dostaly přední i zadní kryt, zadní jen v plném
  modelu kvůli rozpočtu lehkého modelu; tramvajím se odděluje kryt spřáhla). `mhd.glb` 1 364 888 B.
  Rozbitý vůz přejde na plný model a zůstane v něm. Vozy kreslené kódem (Tatra) se jen promáčknou.
  Upraven `test_mhd.py`: vnější díly jsou teď 0, 1, 2, 6 a 7 (nové díly jsou vnější), nový test polohy
  zrcátek a krytů. Při přepnutí do pohledu cestujícího se poškození vozu ztratí (známá odchylka).
  Zrcátko visí na rameni u rohového sloupku, proto se u něj měří jen vodorovná vzdálenost: náraz auta
  do rohu pod zrcátkem ho ulomí, náraz doprostřed čela ne (nový test).
  Zkušební scéna v prohlížeči: autobus po čelním nárazu a nárazu do rohu promáčknutý, levé zrcátko
  pryč, sklo popraskané; tramvaj ztratila zrcátko při čelním nárazu.
  Vzhled vraku zpřesněn: plameny po celé délce auta, kouř, prach a plameny jsou průsvitné kulaté obláčky
  (dřív ostré kosočtverce), dým a plameny nejdřív narostou a pak zmizí, lak černá rychleji (odmocnina
  z ohořelosti), tmavší a nepravidelná rez, oheň zničí i světla.

- **Krok 7 (rozpracovaný):** nová zkouška `tests/e2e/destruction.spec.js` (náraz v 90 km/h, vrak, oprava;
  autobus, trolejbus a tramvaj po nárazu do rohu čela). Při ní se ukázalo, že kryt nárazníku po nárazu
  v 90 km/h zůstal na 0,99 a zrcátko tramvaje na 0,92; kryty nárazníků mají proto pevnost 1,2 a zrcátka
  MHD 2,5. README doplněné. Hra zveřejněná na GitHub Pages ještě během zkoušek (přání autora).

## Zbývá

7. Dokončit související prohlížečové zkoušky (běží), snímky po, protokol `docs/E141.md`, historie.

## Otevřené otázky

Žádné. Autor vybral „jako Carmageddon, ale uvěřitelně“ a „kouř, pak oheň, bez výbuchu“.

## Poslední testy

Krok 3: `npm test` 950/950, `test_auta` 7/7 včetně přestavby v Blenderu bajt po bajtu, sestavení v pořádku.
Krok 4: `npm test` 952/952, sestavení v pořádku. Krok 5: `npm test` 954/954.
