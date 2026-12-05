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

## Ověření prvního kroku

- MacBook: všech 732 testů JavaScriptu, lint, formát a produkční sestavení.
- Chromium s WebGPU: 20 cílených scénářů pro Nastavení, ovladač, kameru, letecké snímky,
  rozlišení, počasí a zeleň. Dále 29 základních a navazujících scénářů včetně rozpočtu
  vykreslování a otisku simulace. Na finálním sestavení znovu prošlo pět scénářů včetně
  překreslení snímků při souběhu s přestavbou grafiky a zachování uložených voleb.
- Vizuální prohlídka na počítači (1280 × 800) a emulovaném telefonu na výšku (390 × 780).

## Krok 2 · Herní potvrzovací dialog

- Jeden dialog obsluhuje smazání uloženého postupu i chybu při mazání, změnu času během směny,
  rychlý přesun z mapy a přesun podle polohy telefonu.
- Výchozí volba je Zrušit. Šipky mění zaměření, Enter nebo A / ✕ použije vybrané tlačítko,
  Esc nebo B / ○ rozhodnutí zruší. Tlačítka fungují také myší a dotykem.
- Otevřený dialog převezme vstup a zastaví kroky hry. Po zrušení se ovládání vrátí na původní
  tlačítko. Testy akcí očekávají herní dialog a dál ověřují následky potvrzení i zrušení.

## Ověření druhého kroku

- MacBook: všech 734 testů JavaScriptu, lint, formát a produkční sestavení.
- Chromium s WebGPU: 23 cílených scénářů pro mapu, směny, uloženou hru, telefon, ovladač
  a celou obrazovku. V navazujícím běhu prošlo 26 scénářů včetně sady `@zaklad`,
  ochrany při chybě a Nastavení. Zkouška kombinující Esc a ovladač prošla po zopakování
  s neutrálním snímkem ovladače po zavření dialogu.
- Vizuální prohlídka potvrzení smazání na emulovaném telefonu 390 × 780.

## Krok 3 · Mobilní HUD a návrat auta na silnici

- Na telefonu na výšku do 430 px jsou vlevo peníze, stav hráče, místo a horní tlačítka.
  Vpravo mají vlastní sloupec minimapa, hodiny a odjezdy zastávky. Oznámení a nápověda
  se vejdou mezi horní ukazatele a spodní ovládání.
- Tlačítko **R** je dostupné při řízení auta na dotykové obrazovce. Používá stejné vyproštění
  jako klávesa R a po vystoupení zmizí.
- Kamera, mapa, rozvoz, akce a návrat na silnici se obsluhují společně už při začátku dotyku.
  Funguje i aktivace kliknutím nebo klávesnicí. Popis tlačítka F nyní nastavuje HUD podle
  aktuální akce.

## Ověření třetího kroku

- MacBook: všech 734 testů JavaScriptu, lint, formát a produkční sestavení.
- Chromium s WebGPU: 19 cílených scénářů pro rozložení HUDu, návrat na vozovku, dotyková
  tlačítka, kameru a celou obrazovku. Prošlo i 28 základních a navazujících scénářů včetně
  otisku simulace, rozpočtu vykreslování, odjezdů, jízdy MHD a dotykových miniher.
- Kontrola obdélníků prvků při chůzi i v autě na 360 × 740, 390 × 780 a 430 × 900.
  Srovnávací JPEG snímky při 390 × 780 jsou v pracovní složce E129 (`hud-telefon-pred.jpg`
  a `hud-telefon-po.jpg`).

## Krok 4 · Zatýkání, nápověda pro ovladač a přesun na mapě

- U hledanosti se při zásahu hlídky objeví „Policie tě zatýká“. Ukazatel čte čas ze stejného
  pravidla, které rozhoduje o zatčení. Při vzdálení od hlídky ubývá a po úniku či zatčení zmizí.
- Po použití ovladače ukáže nápověda **A / ✕** pro akci. Při řízení MHD označí také plyn
  (**RT / R2**) a brzdu (**LT / L2**). Při návratu ke klávesnici, dotyku či odpojení ovladače
  se obnoví odpovídající popisky.
- Vybrané místo na mapě má zkratku **T** nebo **stisk pravé páčky (R3)**. Obě použijí stejná
  pravidla i potvrzení jako tlačítko **Přenést se sem**. Do hledání lze dál psát písmeno T
  a po výběru výsledku Enterem lze zkratku použít rovnou.
- Načítací obrazovka ukazuje stejný dosah v metrech, s jakým hra připravuje okolí. Nízká
  kvalita připravuje 620 m, střední 1 100 m a vysoká i ultra 1 600 m.

## Poslední ověření

- Na MacBooku prošlo všech 737 testů JavaScriptu, lint, kontrola formátu i produkční sestavení.
- Na konečném sestavení prošlo v Chromiu s WebGPU všech 32 vybraných scénářů. Pokryly zásah
  hlídky i únik, popisky na ovladači, přesun a jeho zamítnutí, celou obrazovku a dotykový HUD
  na šířkách 360, 390 a 430 px. Všechny čtyři grafické předvolby dodržely rozpočet vykreslování
  a minutový otisk simulace souhlasil se vzorem.
- Při ověření střídání vstupů čeká zkouška po otevření dialogu klávesnicí na první načtení
  neutrálního ovladače. Pak zkouší pohyb, potvrzení i důsledky přesunu.
- Vizuálně zkontrolován ukazatel na emulovaném telefonu 390 × 780, snímek je v pracovní složce E129
  (`zatykani-telefon.jpg`).

## Zbývá

Závěrečné ověření celé E129, srovnávací snímky, README a protokol `docs/E129.md`.
