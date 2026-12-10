# Stav etapy E139 · Hezčí MHD z Blenderu

Zadání: [E139](E139.md). Větev `claude/pensive-mccarthy-s9gyvl`, od `766c348` (sloučená E138).

## Hotovo

- **Krok 1:** zadání a rozbor dnešních vozů.
  - Autor vybral dnešní čtyři typy podle skutečných plzeňských vozů. Nový bude vnějšek i interiér, důraz
    na čelo, boky, dveře a okna. Kloubové vozy ne.
  - Dnešní vozy mají 954 až 2 328 trojúhelníků na článek nebo vůz, s interiérem 1 506 až 3 776.
  - Hra závisí na skupině karoserie, světel, oken a dveří (`InstancedMesh`), na poloze cedule
    a na polohách dveří, sedadel a kol z `tram-cabin.js`.

- **Krok 2:** skript `tools/blender/mhd.py` a `public/models/mhd.glb` (895 kB, zatím ho hra nečte).
  - Sítě `vuz-plna` a `vuz-lehka` pro tři články 40T, vůz Tatry, autobus a trolejbus, křídla dveří
    `kridlo-styl-uroven` (lehké jen s vnějším lícem). Vrchol nese barevnou skupinu a díl (karoserie,
    vnější sklo a nástupní prostor, světla).
  - Trojúhelníky s křídly dveří (plná / lehká; limit 3 500 nebo 5 000 / dnešní vůz):

    | Vůz | Plná | Lehká |
    | --- | --- | --- |
    | Články 40T (přední, střední, zadní) | 2 548, 1 702, 2 510 | 818, 588, 818 (954, 1 004, 954) |
    | Vůz Tatry | 4 802 | 1 692 (2 328) |
    | Autobus | 4 364 | 1 260 (1 326) |
    | Trolejbus | 4 393 | 1 475 (2 276) |

  - Délka, šířka i výška jsou do 3 cm od dnešních vozů. Výš sahají jen izolátory sběračů (o 8 až 10 cm)
    a tyče trolejbusu, do strany a dopředu zrcátka (u autobusu o 19 cm). Podvozky 40T mají rozvor
    1,8 m (dnes 1,16 m), jejich středy zůstaly.
  - Oprava v kroku 3: plzeňská 40T je obousměrná (kabiny na obou koncích, dveře na obou bocích; brožura
    Škoda ForCity Smart Plzeň, Seznam Zprávy, Railway Supply). Zadní článek proto dostal zrcátka také;
    dřívější tvrzení o jednosměrném voze bylo chybné.
  - Test `tests/test_mhd.py`: sítě, skupiny, počty, rozměry, otvory dveří a zakrytí zavřenými křídly
    (paprsky), kola a podvozky na místech z `tram-cabin.js`, cedule těsně před čelem a bokem, světla
    na obou koncích a stranách, opakované sestavení bit po bitu.
  - Náhledy z Blenderu (čela, boky, zádě) prohlédnuté: 40T, Tatra, SOR NS 12 i 26Tr odpovídají předlohám.

- **Krok 3:** interiéry v Blenderu, sítě `vuz-interier` (díly interiér, okna, stropní světla).
  - Podlaha ve výšce dnešních vozů (40T 0,36 m, autobusy 0,34 m, Tatra 0,82 m se sníženou částí
    0,45 m a schodem 0,635 m uprostřed), boční stěny s ostěním a skly oken, příčky, strop se dvěma pásy
    světel, madla na držácích, visací displeje u dveří, tyče se zastávkovými tlačítky.
  - Sedadla na místech z `tram-cabin.js` (x ±0,81 m, čelem dopředu); v autobusech nad koly na krytu
    kola (sedák 1,1 m). Podesty nad podvozky 40T, kryty kol autobusů, plošina vzadu.
  - Konce: stěna kabiny řidiče s dveřmi a okénkem (40T, Tatra), průchod do kloubu (40T), zadní stěna
    s oknem (Tatra, autobusy), stanoviště řidiče autobusu s palubní deskou a přepážkou.
  - Bok Tatry nad podvozky sahá níž (0,80 m místo 0,84 m), aby podlaha vozu nevyčnívala.
  - Trojúhelníky interiéru (při svezení s plným vnějškem a křídly, limit 9 000): 40T 1 126, 1 452,
    1 126 (3 674, 3 154, 3 636), Tatra 1 910 (6 712), autobus 1 389 (5 753), trolejbus 1 382 (5 775).
    GLB má 1,35 MB (limit 1,5 MB).
  - Nové testy: podlaha a volno nad hlavou všude, kudy hráč chodí; sedadla na místech a ve výšce;
    stěny z uličky (stěna nebo sklo, víc než polovina skla); stropní světla; interiér nevyčnívá
    z karoserie (paprsky z krajních bodů ven).
  - Náhledy zevnitř (40T přední a střední článek, sedadla, Tatra, autobus, trolejbus) prohlédnuté.

- **Krok 4:** hra čte `models/mhd.glb` jako podepsanou nepovinnou vrstvu (`src/entities/transit-model.js`).
  - Vůz z modelu má stejnou skupinu jako vůz z kódu (karoserie, světla, okna, křídla dveří
    `InstancedMesh`, cedule), takže dveře, cedule, směrovky i noční okna fungují beze změny.
  - Venku plný model do 60 m od kamery, lehký od 75 m (hystereze), v předvolbě „nízká“ vždy lehký.
    Při svezení plný vnějšek s interiérem a skly oken.
  - Měch mezi články 40T s modelem má podlahu 0,357 m (článek 0,36 m), dnešní měch zůstal 0,475 m.
  - Výška pohledu: vsedě podle sedáku pod hráčem (sedadla nad koly autobusu +0,29 m), u Tatry vestoje
    podle podlahy (nízká část 0,45 m, schod 0,635 m).
  - `?mhd=puvodni`, `?obraz=puvodni` i `?modely=0` vrací vozy z kódu; vadný soubor se odmítne podle otisku.
  - Testy `tests/transit-model.test.js` (11) a prohlížečový `tests/e2e/mhd-models.spec.js` (všechny čtyři
    typy zvenku, uvnitř, z dálky; nízká předvolba; `?mhd=puvodni`).

## Zbývá

5. Zkoušky v prohlížeči, rozpočet, výkon a snímky před a po.
6. Protokol, README, „O hře“ a historie.

## Otevřené otázky

- Trolejbus má ve hře dvoje dveře, skutečný 26Tr troje. Polohy dveří se v etapě nemění (mimo rozsah).

## Poslední zkoušky

- Krok 4: `npm test` 942/942, `npm run build` v pořádku, `npm run lint` a `npm run format:check` bez nálezů.
  Chromium 158 v cloudovém kontejneru bez okna ztratí zařízení WebGPU už při startu hry („A valid
  external Instance reference no longer exists“), stejně na čisté `main`. S oknem ve virtuální obrazovce
  (`xvfb-run -a npx playwright test --headed`) běží i se snímky; nastavení projektu se nemění.
  `tests/e2e/mhd-models.spec.js` 3/3 (4,2 min). Ostatní prohlížečové zkoušky MHD v kroku 5.

- Krok 3: `npm test` 931/931, `npm run build` v pořádku, `npm run test:python` 95 testů (7 přeskočeno bez
  Blenderu), `tests/test_mhd.py` s `BLENDER_PYTHON` 13/13 včetně opakovaného sestavení, `npm run lint`
  a `npm run format:check` bez nálezů. Manifest grafiky obnoven.

- Krok 2: `npm test` 931/931, `npm run build` v pořádku, `npm run test:python` 91 testů (7 přeskočeno bez
  Blenderu), `tests/test_mhd.py` s `BLENDER_PYTHON` 9/9 včetně opakovaného sestavení, `npm run lint`
  a `npm run format:check` bez nálezů. Manifest grafiky doplněn přes `tools/freeze_graphics.mjs`.
