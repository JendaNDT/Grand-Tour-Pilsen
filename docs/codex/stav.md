# Stav etapy E144 · Realističtí chodci a hlavní postava z MakeHuman

Zadání: [docs/codex/E144.md](E144.md). Větev `claude/kind-knuth-1sx3i0`.

## Hotovo

- Krok 1: zadání a stažení podkladů.
  - `tools/postavy-mh.json`: archivy anny 0.6.2 (PyPI) a ara3d-data 1.3.0 (npm) připnuté adresou,
    velikostí a sha256, licence CC0-1.0 s doklady (soubor v archivu a doslovná citace: METADATA,
    `LICENSE.md` a hlavička `base.obj` u anny, `package.json` a `assets/LICENSE.txt` u ara3d).
    Seznam 654 souborů s velikostí a sha256 spočítanými z archivů: z anny 583 (`base.obj`,
    `LICENSE.md`, METADATA, skupiny vrcholů, rig a váhy game_engine, všech 349 souborů
    `targets/macrodetails/` včetně `height/` a `proportions/` a všech 228 souborů `targets/breast/`),
    z ara3d 71 (`package.json`, `LICENSE.txt`, 27 souborů `.pack` a 42 textur). Klíč `verze`
    zatím jen Blender 5.3.0 a Python 3.13.
  - `tools/postavy_mh/stahni.py`: stáhne archivy přes urllib (proxy a balík CA z prostředí), nebo
    zkopíruje místní kopii (`--archiv JMENO=CESTA`), `--jen` vybere archiv. Velikost a sha256 všech
    archivů ověří dřív, než cokoli rozbalí. Pak zkontroluje všechny položky archivu, i mimo seznam
    (bezpečné jméno, obyčejný soubor, jediný výskyt, nejvýš 64 MB); jediná vadná položka odmítne
    celý archiv. Teprve potom rozbalí soubory ze seznamu po jednom přes dočasný soubor s ověřením
    sha256. Stažení opakuje i po přerušeném přenosu (IncompleteRead, zkrácená odpověď). Soubory
    navíc ve složce `rozbaleno/<archiv>` (starší seznam, zbytky `.part`) ohlásí.
  - `tests/test_postavy_mh_zdroje.py` (20 testů): schéma manifestu, položky ze zadání včetně makro
    targetů dospělých; syntetické tar.gz a zip, každá nebezpečná položka zvlášť a mimo seznam
    (`../x`, `/etc/x`, symbolický a pevný odkaz, fifo, zařízení, složka, šifrovaná, zdvojená,
    nad strop) odmítne celý archiv s danou hláškou a nic nezapíše; špatný sha256 archivu i souboru;
    stažení bez sítě včetně opakování. S daty v `data-raw/` ověří po archivech otisky, citace
    dokladů a že ve složce není nic navíc.
  - README (Zdroje a licence dat) a „O hře“ uvádějí MakeHuman/MPFB2, anny 0.6.2 a ara3d-data 1.3.0
    pod CC0 1.0 s citací oddílu C prohlášení MakeHuman a s poznámkou o odstranění loga. Nový test
    v `tests/about-text.test.js`.
  - Podklady rozbalené v `data-raw/postavy-mh/rozbaleno/` (57 MB, archivy 135 MB). Stažení ze sítě
    bez `--archiv` ověřeno pro oba archivy (do dočasné složky).
  - `docs/data.md`: oddíl Podklady postav MakeHuman (příkaz, volby, kam se co uloží).
- Odchylky a upřesnění kroku 1 (do protokolu `docs/E144.md`):
  - Zadání E144.md doplněno o `targets/breast/*` (tvar žen z makro targetů je potřebuje, v seznamu
    chyběly) a upřesněno, že `targets/macrodetails/*` zahrnuje `height/` a `proportions/`.
  - `doklad` v manifestu je seznam záznamů (soubor v archivu a doslovná citace), ne jeden soubor.
  - Z textur ara3d jen barevná a `_dye` podle zadání; vynechané `_solid`, `_racer`, normálové mapy
    a kůže `young_caucasian_male2`/`female2`. Boty shoes04, 05 a 06 v archivu `_dye` nemají.
  - Po kontrole kroku 1: rozbalovač dřív položky mimo seznam přeskakoval, teď podle zadání odmítne
    archiv s jakoukoli nebezpečnou položkou. Test `…mimo_seznam_se_nectou` nahrazen opačným.
    Oba skutečné archivy mají jen obyčejné soubory s bezpečnými jmény (1 603 a 1 310 položek).

## Zbývá

- Kroky 2–11 podle zadání.
- Krok 4: `tools/blender/postavy_mh.py` se jmenuje stejně jako balíček `tools/postavy_mh/`. Při
  spuštění přes `python3` i podle zvyklosti ostatních skriptů (`sys.path.insert` vlastní složky) je
  `tools/blender` první v cestě modulů, takže `import postavy_mh` by v něm načetl sám skript.
  Balíček v blenderovém skriptu načíst výslovnou cestou (importlib) a v testech skript nevkládat
  do `sys.modules` pod jménem `postavy_mh`.

## Otevřené otázky

- Hlavní postava: tmavé tričko pod bundou (výchozí), nebo tmavá košile s límečkem z téhož outfitu?
  Rozhodne autor podle náhledů po kroku 5.
- Prostředí cloudu má Pillow 13.0.0, `tools/requirements.txt` povoluje jen < 13. Verze numpy
  a Pillow do klíče `verze` doplnit v kroku 6, až na nich bude záviset WebP.

## Poslední testy

- `npm test`: 975 testů, vše prošlo.
- `npm run test:python` (s balíčky z `tools/requirements.txt`): 121 testů, OK, 7 přeskočených
  (Blender a úplný městský archiv).
- `npm run lint`, `npm run format:check`, `npm run build`: v pořádku.
- `python3 -I tools/postavy_mh/stahni.py --archiv anny=… --archiv ara3d=…`: do prázdné složky
  654 souborů ověřeno a zapsáno, kód 0; strom je shodný s `data-raw/postavy-mh/rozbaleno/`, kde
  druhý běh nic nepřepsal. Poškozený archiv: česká chyba, kód 1, nic nevzniklo.
- Zkusmé vrácení oprav (vypnutá kontrola druhu, přeskakování položek mimo seznam, opakování bez
  IncompleteRead nebo bez zkrácené odpovědi) testy pokaždé zachytí.
- Cesta přes HTTPS_PROXY ověřena: `urlopen` s `ssl_kontext()` a `NO_PROXY=localhost` vrátil
  u obou archivů 206 (požadavek na první 1 KiB), stejně jako přímé spojení.
- `tests/e2e/menu.spec.js` (panel „O hře“): 5 z 5. Test „uložená poloha po obnovení“ nejdřív
  vypršel na 90 s při startu hry v cloudu, s limitem jako na GitHubu (`CI=1`, 300 s) prošel.
