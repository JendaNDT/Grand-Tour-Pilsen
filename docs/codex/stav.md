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

## Zbývá

2. Skript Blenderu `tools/blender/auta.py`: všechny typy ve dvou úrovních, GLB, náhledy, test v Pythonu.
3. Načtení modelu ve hře, poškození, světla, směrovky, přepínání úrovní a testy v Node.
4. Zkoušky v prohlížeči, rozpočet, výkon a snímky před a po.
5. Protokol, README, „O hře“ a historie.

## Otevřené otázky

- Žádné.

## Poslední zkoušky

- Krok 1: beze změny kódu. Výchozí stav: E137 sloučená, kontroly `rychle` a `prohlizec` zelené.
