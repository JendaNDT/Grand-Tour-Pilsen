# Stav etapy E138 · Hezčí auta z Blenderu

Zadání: [E138](E138.md). Větev `claude/pensive-mccarthy-s9gyvl`, od `19a010c` (sloučené E136 a E137).

## Hotovo

- **Krok 1:** zadání a rozbor dnešních aut.
  - Autor vybral všechna osobní auta. Fabia II zůstává auto hráče. Důraz je na hladkou karoserii,
    světla s maskou a kola s disky, interiér ne.
  - Dnešní auta mají 1 674 až 2 188 trojúhelníků (nízká předvolba 1 254 až 1 776). Plochy jsou rovné
    a hrany ostré.
  - Hra závisí na dílech poškození (souvislé rozsahy vrcholů), skupinách světel `aLens`, směrovkách
    po polovinách, sdíleném kole a poloze kol z `carChassis()`.
  - Snímky dnešních aut (řada zepředu, zezadu, zblízka, shora) jsou připravené pro protokol.

- **Krok 2:** skript Blenderu `tools/blender/auta.py` a model `public/models/auta.glb` (689 kB).
  - Karoserie ze dvou hladkých ploch z příčných řezů (vana a kabina). Okna, sloupek B a čelní a zadní
    sklo jsou části kabiny. Světla, maska, sání, mlhovky, SPZ, spáry, kliky, stěrače a lemy podběhů
    jsou nálepky promítnuté na karoserii. Zrcátka, ližiny (kombi, SUV) a odtrhová hrana (sporťák).
  - Kola s disky pěti vzorů (5, 6, 10 a 7 paprsků, plech dodávky). Doplňky taxi a policie zvlášť.
  - Plná úroveň se čtyřmi koly 2 500 až 2 900 trojúhelníků, lehká 1 070 až 1 140.
  - Vrchol nese skupinu barvy a díl. Nálepky na kapotě, předních dveřích a nárazníkích patří k dílu,
    aby se utrhly s ním. Pod díly jsou tmavé kryty, aby utržený díl neodkryl prázdné auto.
  - `glb_kanon.py` umí volbou `cela_uv` zapsat celočíselné souřadnice textury v 16 bitech (−75 kB).

## Zbývá

3. Načtení modelu ve hře, poškození, světla, směrovky, přepínání úrovní a testy v Node.
4. Zkoušky v prohlížeči, rozpočet, výkon a snímky před a po.
5. Protokol, README, „O hře“ a historie.

## Otevřené otázky

- Žádné.

## Poslední zkoušky

- Krok 1: beze změny kódu. Výchozí stav: E137 sloučená, kontroly `rychle` a `prohlizec` zelené.
- Krok 2: `npm run test:python` 82 testů v pořádku (6 přeskočeno bez Blenderu). S `BLENDER_PYTHON`
  se auta i postavy sestaví bajtově stejně jako v `public/models/`.
