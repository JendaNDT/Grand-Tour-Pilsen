# E129 · Nastavení, potvrzování, mobilní HUD a ovladač

Větev `etapa/E129` vychází z `main` po sloučení E127 (`6edec08`). E129 vyžaduje dokončenou
E126. Zadání a pořadí prací jsou v [E129.md](E129.md).

## Krok 1 · Nastavení a náhled v pauze

- Nabídka má čtyři sekce: **Ovládání a kamera**, **Grafika a obraz**, **Svět a čas** a **Zvuk**.
  Letecké snímky jsou v grafice. Všechny dosavadní volby zůstávají čitelné ze starších uložených her.
- Posuvníky citlivosti odpovídají dostupné myši a dotyku. Zařízení s oběma způsoby ovládání ukazuje
  oba. Nedostupné efekty a volby vypnutého zvuku jsou zašednuté s vysvětlením. Ovladač je přeskočí.
- Počasí a částice se v pauze překreslí ihned. Letecké snímky se překreslují po jednotlivých
  dlaždicích, jakmile se načtou a grafika je připravená. Náhled neposouvá čas hry.

## Poslední ověření

- MacBook: všech 732 testů JavaScriptu, lint, formát a produkční sestavení.
- Chromium s WebGPU: 20 cílených scénářů pro Nastavení, ovladač, kameru, letecké snímky,
  rozlišení, počasí a zeleň. Dále 29 základních a navazujících scénářů včetně rozpočtu
  vykreslování a otisku simulace. Na finálním sestavení znovu prošlo pět scénářů včetně
  překreslení snímků při souběhu s přestavbou grafiky a zachování uložených voleb.
- Vizuální prohlídka na počítači (1280 × 800) a emulovaném telefonu na výšku (390 × 780).

## Zbývá

1. Sdílený herní potvrzovací dialog s ovládáním klávesnicí, dotykem a herním ovladačem.
2. Mobilní HUD na výšku a dotykový návrat vozidla na silnici.
3. Průběh zatýkání, nápověda pro ovladač, zkratka rychlého přesunu a skutečná vzdálenost při načítání.
4. Závěrečné ověření, srovnávací snímky, README a protokol `docs/E129.md`.
