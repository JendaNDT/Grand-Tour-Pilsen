# Stav etapy E144 · Realističtí chodci a hlavní postava z MakeHuman

Zadání: [docs/codex/E144.md](E144.md). Větev `claude/kind-knuth-1sx3i0`.

## Hotovo

- Krok 1 (0e5d6f8): `tools/postavy-mh.json` (anny 0.6.2, ara3d-data 1.3.0, CC0-1.0), `stahni.py` se sha256.
- Krok 2 (147ceaa): kostra, ragdoll a pózy z tabulky `KOSTRA_E137`; otisk `tests/fixtures/postava-e137.json`.
- Krok 3: typy těl (`telo.py`, `pack.py`, 13 typů). Odchylky: kvádry max(0,9; f90), paže 7°/9° od těla.
- Krok 4 (8fbdcfc): oblečení, vlasy, úrovně. Odchylky (meze podle měření): paprsky L1/L0 až 3,25 %,
  vazba dlouhých vlasů p95 12,4–14,2 mm, viditelné tělo L0 2 445–2 503.
- Krok 5 (3e805c2): hrdina `tricko`/`kosile` (L0/L1/L2 5 488/1 934/820). Odchylky: tmavé prsty L2,
  stíny textury u kapes, kravata v barvě košile, kůže v podpaží saka M5, škvíra ponožky shoes06.
- Krok 6 (71aee61): `atlas.webp` 374 488 B, `postavy-mh.glb` 2 197 720 B (2,3 kB pod mezí), převzato.
- Krok 7 (169f75a): načtení za `?postava=realisticka` (`character-mh.js`, `glb.js`, `data.js`), Lambert
  se sRGB barvou vrcholu, všichni L1, zlaté vzorky proti Pythonu do 2e-6 m.
- Krok 8: pózy podle proporcí typů (necommitováno, čeká na kontrolu).
  - `poseTuning(kostra)` (`character-skeleton.js`): tabulka s `pozy` (E137) bere naměřené úhly, tabulka
    MakeHuman dostane ruce v bok a telefon z IK (`util/ik.js`: Levenberg–Marquardt s číselnou Jacobiho
    maticí, nejdřív blízko úhlům E137, pak přesně na cíl, v mezích kloubů). Nové klíče `phoneArm`
    a `ride`; `bike` beze změny (test E137 hlídá klíče). Výpočet 4–11 ms na typ, jednou na kostru.
  - Telefon: `mhSkeleton` nese `telefon: { stred, osy }` (soustava dlaně z kusy.py); IK pravé paže na
    bod 0,30 m před očima a 0,18 m pod nimi, kost telefonu natočená displejem k očím, horní hranou od nich.
  - Ruce v bok: zápěstí do pasu 2 cm vně kvádru pánve a 2 cm před osu pasu (`akimboTarget`).
  - Kolo: `bike-geometry.js` (čísla kola bez three.js). Ohyb v rovině y–z s průměty článků; předklon
    hrudníku, aby ruce dosáhly jako u E137 (0,68–0,83 rad místo 0,58), hlava ho vyrovná. Sedlo a rám: viz oprava.
  - Pizza: u tabulek bez `pozy` je zadní stěna krabice 3 cm před přední stěnou kvádru pánve/hrudníku.
  - Ragdoll: zvoleno **vypnutí srážek** dvojic, jejichž kvádry se v klidu překrývají nebo jsou blíž
    než 5 mm (`restContacts`: předloktí–stehno 2–18 mm u všech typů, u Z3 a M5 i předloktí–pánev),
    přes `GroupFilterTable` vytvořenou `DisableParentChildCollisions`. Zmenšení kvádrů o 18 mm by
    zúžilo předloktí o 16 % a ruka by vleže zajížděla do země; ruka na stehně je přirozená a Jolt totéž
    dělá pro rodiče a dítě. U E137 je seznam prázdný (nejbližší dvojice 37 mm), pád beze změny.
  - Naměřeno (nejhorší typ, mez): ruce v bok 0,00 cm (≤ 2); telefon 0,339–0,370 m (0,25–0,40), displej
    1,5° (≤ 20); kolo zápěstí a kotník < 0,1 mm (≤ 2 a 3 cm; test kroku 7 zpřísněn z 10 a 1,5 cm na
    2 a 1,5 cm); prokluz při 1,0–1,4 m/s 1,0–1,9 cm (≤ 2); pizza −0,0…4,6 cm před oblečeným břichem
    (0–6); plavání oči 6–13 cm nad hladinou; Jolt Z5 a M6 klid za 2,1–2,3 s (≤ 4), bez NaN a výbuchu.
  - Testy: nový `tests/character-poses-mh.test.js` (11), `tests/e2e/postavy-mh-pozy.spec.js` (4: pizza
    a kolo, voda, telefon/bok a pád, taxi). Snímky `data-raw/kandidat/nahledy/poza-*.jpg` (pizza, kolo,
    voda, plavani, telefon-bok, pad, taxi; 1280 × 720, 68–161 kB) s `NAHLEDY_POSTAV=<adresář>`.
  - Odchylky: **mávání nad temenem** nejde splnit s úhly ani jinak – v mezích kloubu ramene (85°/90°)
    je dlaň nejvýš 4–8 cm pod temenem u každé kostry, s úhly E137 13–18 cm (E137 13,6); test hlídá
    dlaň u hlavy ≤ 20 cm pod temenem a 15 cm nad ramenem. **Prokluz** ≤ 2 cm platí do 1,4 m/s; chodci
    chodí 1,2–1,7 m/s a pózy chůze kloužou už u E137 (1,7 m/s 2,9 cm, 2,4 m/s 6, 4 m/s 14), test tam
    hlídá typ ≤ E137 × délka kroku + 2 cm (typy 3,0–3,1 cm při 1,7 m/s). Výrazný předklon na kole u vysokých typů. Krabice pizzy není v rukou (ani u E137, ruce
    visí); telefon je u brady, protože cíl je 18 cm pod očima.

- Oprava po kroku 8 (necommitováno): dvě vady ze snímků `poza-kolo.jpg` a `poza-telefon-bok.jpg`.
  - **Kolo** – příčina: `rideFit` dával kyčel MakeHuman do výšky kyčle E137 (0,9 cm pod vrchem sedla), ale
    kvádr pánve MH sahá 9–10 cm pod kloub, takže pánev zapadla do sedla (sedlo a sedlovka nebyly vidět, jezdec
    „visel“ nad zadní stavbou), a sedlo se vysouvalo o +12 cm. Černý kvádr u šlapek je baterie E137, silná
    trubka je spodní trubka E137, která končí 14 cm za představcem. Oprava: pánev 1 cm nad vrchem sedla,
    vysunutí sedla jen podél sedlové trubky v mezích −15…+20 cm (typy −10,7…+6,3 cm, hrdina +1,9), zbytek
    dorovná ohyb nohy; rám MH (`bikeFrame(saddle, true)`) má při zasunutí kratší sedlovou trubku, ocelovou
    sedlovku nad ní a spodní a horní trubku dotaženou k představci. `ride.frame` = `'e137'`/`'mh'`; rám E137
    (výchozí hra) je sdílená geometrie se stejným otiskem jako dřív. Zápěstí a kotník dál 0,00 cm od cíle.
  - **L1** – vada v datech, ne ve skládání (Node = Python). `uroven_kusu` dělí síť podle UV a kopie vrcholu
    na švu se navázaly na tělo každá zvlášť; na jiném typu (i odsunem L1) se rozešly, rukáv ženského obleku
    měl na L1 škvíru až 4 cm. Boty L1 se neodsouvaly nad kotník L1 (o 6 mm širší než L0) → pruhy u ponožky.
    Oprava: `kusy.sjednot_vazbu_svu` (kopie dostanou vazbu první) a `odsun_nad_telo` i pro boty L1.
  - Testy: `tests/postavy-mh-l1.test.js` (švy na všech typech < 0,1 mm; paprsky L0 proti L1 u 40 podob),
    2 nové testy kola v `character-poses-mh.test.js`, Python `test_kopie_vrcholu_na_svu_maji_spolecnou_vazbu`.
    Změněná očekávání: e2e kolo hlídá pánev 0–3 cm nad sedlem a `frame` `'mh'` místo vysunutí sedla > 10 cm
    (to bylo příčinou vady); Python `NESHODA_KUSU` mužů 1,6 → 2,0 % (bota shoes04 L1 po odsunu nad tělo L1
    až o 12 mm širší než L0, obrys u M3 a M5 v obleku 1,90 a 1,65 %; kůže místo kusu klesla).
  - Data: `kusy` → `urovne --bez-blenderu` → `hrdina --bez-blenderu` → `kandidat` → `prevzit --prevzit`; změnil se
    jen `postavy-mh.glb` (stejná velikost 2 197 720 B), atlas shodný, `vzorky_hry.py` obnovil zlaté vzorky.
    Kůže místo látky na L1 (8 azimutů): ženský oblek 1,05–1,23 % → 0,17–0,25 %, u kotníku 465–625 → 35–94 paprsků.
  - Odchylky: zaparkovaná kola mají i v realistickém režimu rám E137 (rám MH dostane až kolo hráče);
    spodní trubka E137 dál končí za představcem (výchozí hra se nemění); na L1 zbývá tělo nad rukávem
    o 0,4–1,8 mm (tenký proužek u Z2 na paži, tečky u výstřihu, lemu halenky a horního okraje ponožky
    na snímku) a lemy L1 končí jinde než L0 (0,05–0,52 % paprsků). Návrh: odsun L1 nad tělo i u trojúhelníků
    těla sousedících s maskou.

## Zbývá

- Krok 9: materiál atlasu (barva = atlas × vrchol × 2, alfa jen vlasy L0, `composeMh(..., { atlas: true })`
  pro oči), sRGB barvy vrcholů dekódovat v uzlu materiálu.
- Krok 10: L0 a L2 ve hře (dnes všichni L1), složení L1/L2 při instalaci; případně předpočítat
  `poseTuning` všech typů při instalaci modelu (dnes 4–11 ms při prvním chodci daného typu).
- Krok 11: celá sada `npm run test:e2e`; na GitHubu se při push spouští jen `rychle`, `prohlizec` až u PR.
- Krok 4: kůže v podpaží saka M5, průnik ruky měřit proti kalhotám.

## Otevřené otázky

- Rozhodnuto autorem: obě varianty hrdiny zůstávají, výchozí `tricko`. Žena se sportovním topem zůstává.
- Cloud má Pillow 13.0.0, `tools/requirements.txt` povoluje < 13; kandidát sestaven ve venv (Pillow 12.3.0,
  libwebp 1.6.0). Jiná libwebp dá jiné bajty WebP.

## Poslední testy

- Krok 7: `npm test` 1 001 OK, `npm run test:python` 301 OK, prohlížeč postavy-mh 3/3 a dotčené.
- Krok 8: `npm test` 1 012 OK (nové 11), lint, format:check, code_metrics (79/29 jako dřív), build OK.
  Prohlížeč (`CI=1`, Chromium s WebGPU, 44,6 min): postavy-mh-pozy 4/4, postavy-mh, character-motion,
  pedestrians, bike, water, taxi, pizza, otisk-simulace a character: 43 OK, 1 přeskočený (podmíněný
  `test.skip` v pizza.spec.js), očekávání beze změny. `npm run test:python` nespuštěn (tools/ beze změny).
- Oprava po kroku 8: `npm test` 1 015 OK, lint, format:check, code_metrics (79/29), build OK,
  `npm run test:python` 302 OK (11 přeskočených pomalých nebo bez kandidáta). Prohlížeč (`CI=1`, 17,7 min):
  postavy-mh-pozy, postavy-mh, bike, character-motion 15/15; snímky `poza-*.jpg` obnoveny.
