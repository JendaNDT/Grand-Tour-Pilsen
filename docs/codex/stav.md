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
    | Články 40T (přední, střední, zadní) | 2 548, 1 702, 2 434 | 818, 588, 770 (954, 1 004, 954) |
    | Vůz Tatry | 4 802 | 1 692 (2 328) |
    | Autobus | 4 364 | 1 260 (1 326) |
    | Trolejbus | 4 393 | 1 475 (2 276) |

  - Délka, šířka i výška jsou do 3 cm od dnešních vozů. Výš sahají jen izolátory sběračů (o 8 až 10 cm)
    a tyče trolejbusu, do strany a dopředu zrcátka (u autobusu o 19 cm). Zadní článek 40T nemá zrcátka,
    protože plzeňské 40T jezdí jen jedním směrem. Podvozky 40T mají rozvor 1,8 m (dnes 1,16 m),
    jejich středy zůstaly.
  - Test `tests/test_mhd.py`: sítě, skupiny, počty, rozměry, otvory dveří a zakrytí zavřenými křídly
    (paprsky), kola a podvozky na místech z `tram-cabin.js`, cedule těsně před čelem a bokem, světla
    na obou koncích a stranách, opakované sestavení bit po bitu.
  - Náhledy z Blenderu (čela, boky, zádě) prohlédnuté: 40T, Tatra, SOR NS 12 i 26Tr odpovídají předlohám.

## Zbývá

3. Interiéry v Blenderu (do GLB se vejde ještě asi 600 kB, interiéry musí být úsporné).
4. Načtení modelu ve hře a testy v Node.
5. Zkoušky v prohlížeči, rozpočet, výkon a snímky.
6. Protokol, README, „O hře“ a historie.

## Otevřené otázky

- Trolejbus má ve hře dvoje dveře, skutečný 26Tr troje. Polohy dveří se v etapě nemění (mimo rozsah).

## Poslední zkoušky

- Krok 2: `npm test` 931/931, `npm run build` v pořádku, `npm run test:python` 91 testů (7 přeskočeno bez
  Blenderu), `tests/test_mhd.py` s `BLENDER_PYTHON` 9/9 včetně opakovaného sestavení, `npm run lint`
  a `npm run format:check` bez nálezů. Manifest grafiky doplněn přes `tools/freeze_graphics.mjs`.
