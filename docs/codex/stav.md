# Stav etapy E139 · Hezčí MHD z Blenderu

Zadání: [E139](E139.md). Větev `claude/pensive-mccarthy-s9gyvl`, od `766c348` (sloučená E138).

## Hotovo

- **Krok 1:** zadání a rozbor dnešních vozů.
  - Autor vybral dnešní čtyři typy podle skutečných plzeňských vozů. Nový bude vnějšek i interiér, důraz
    na čelo, boky, dveře a okna. Kloubové vozy ne.
  - Dnešní vozy mají 954 až 2 328 trojúhelníků na článek nebo vůz, s interiérem 1 506 až 3 776.
  - Hra závisí na skupině karoserie, světel, oken a dveří (`InstancedMesh`), na poloze cedule
    a na polohách dveří, sedadel a kol z `tram-cabin.js`.

## Zbývá

2. Skript Blenderu s vnějškem čtyř typů ve dvou úrovních.
3. Interiéry v Blenderu.
4. Načtení modelu ve hře a testy v Node.
5. Zkoušky v prohlížeči, rozpočet, výkon a snímky.
6. Protokol, README, „O hře“ a historie.

## Otevřené otázky

- Trolejbus má ve hře dvoje dveře, skutečný 26Tr troje. Polohy dveří se v etapě nemění (mimo rozsah).

## Poslední zkoušky

- Krok 1: beze změny kódu. Výchozí stav: E138 sloučená, kontroly `rychle` a `prohlizec` zelené.
