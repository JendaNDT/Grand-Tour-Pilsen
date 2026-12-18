# Zadání pro Codex

Každá etapa plánu má vlastní soubor s úplným zadáním. Codex si sám načte stálá pravidla z
[AGENTS.md](../../AGENTS.md), takže do Codexu stačí vložit krátkou zprávu podle šablon níže.
Přehled etap a jejich vztahy jsou v [plánu](../plan-presnost-a-vzhled.md). Popis jednotlivých
vylepšení je v [katalogu](../fyzika-a-grafika.md).

Etapy E31–E36 navazují na audit hry. Jejich pořadí, závislosti a odkazy na jednotlivá zadání shrnuje [plán oprav](../plan-oprav-po-auditu.md).

Etapy E84–E95 navazují na [audit kódu z 28. 11. 2026](../audit-2026-11-28.md). Nemění chování hry,
přestavují kód a zavádějí pojistky. Pořadí, závislosti a rozhodnutí autora shrnuje
[plán refaktorizace](../plan-refaktorizace-po-auditu.md).

Etapy od E96 předělávají zvuky ze syntetických na skutečné nahrávky. Pořadí shrnuje
[plán skutečných zvuků](../plan-zvuky.md).

Etapy E101–E103 vylepšují vzhled stromů, oblohy se slunečními paprsky a noční i jízdní
atmosféru. Pořadí shrnuje [plán vzhledu a atmosféry](../plan-vzhled-a-atmosfera.md).

Etapy E106–E112 zlepšují povrch země: chodníky, náměstí, pěšiny, trávníky a přírodní plochy.
Výchozí stav, pořadí a otevřené otázky shrnuje [plán povrchu země](../plan-povrch-zeme.md).

Etapy E115–E118 rozšiřují kameru a ovládání. Pořadí a závislosti jsou v
[hlavním plánu](../plan-presnost-a-vzhled.md#další-etapy-po-e114). Další větev vždy
navazuje na místně ověřenou předchozí etapu. Společný pull request a kontroly `rychle`
a `prohlizec` patří až na konec E118.

Etapy E120–E125 vylepšují přehledovou 2D mapu (`M`): piktogramy a filtry vrstev, bohatou
kartu místa s náhledem trasy, objevování území, živou MHD a hlídky policie, rychlý přesun
na objevená místa a letecký podklad z ortofota. Pořadí, závislosti a zásady shrnuje
[plán 2D mapy](../plan-2d-mapa.md).

Etapy E126–E131 navazují na [audit hry ze 4. 12. 2026](../audit-2026-12-04.md). Zaměřují se
výhradně na opravy chyb, zelené noční testy, lepší pocit z jízdy a chůze, přehlednější
Nastavení a mobilní HUD, výkon 60 FPS a čistší zvuk i kód. Pořadí, závislosti a zásady
shrnuje [plán doladění hry](../plan-doladeni-hry.md).

Etapy E145–E147 přidávají lidi v práci z Microsoft Rocketbox: [E145](E145.md) postaví modely všech
profesí a zapojí policisty včetně zatýkání, [E146](E146.md) přidá pracovní místa s dělníky, E147 řidiče
MHD a pošťáka. Obrys E147 je v zadání E145 (oddíl Navazující etapy).

## Pořadí a volba modelu

Model a úroveň uvažování vychází z popisu OpenAI: Astra je nejschopnější model pro náročnou
práci; 6.1 Sol má podobné výsledky za nižší cenu a hodí se na dlouhou práci podle jasného
zadání. Když Sol v některé etapě opakovaně selže, přepni ji na Astru.

| Etapa | Obsah | Stavba | Kontrola |
| --- | --- | --- | --- |
| [E13](E13.md) | příprava a měření · [protokol](../E13.md) | Sol, Medium | Sol, Medium |
| [E14](E14.md) | three.js 0.187 · [protokol](../E14.md) | Sol, High | Sol, Medium |
| [E15](E15.md) | WebGPU a materiály v TSL · [protokol](../E15.md) | Astra, High | Astra, High |
| [E16](E16.md) | ortofoto · [protokol](../E16.md) | Sol, High | Sol, Medium |
| [E17](E17.md) | grafika A: světlo a obraz · [protokol](../E17.md) | Sol, High | Astra, Medium |
| [E18](E18.md) | fyzika Jolt a auto hráče · [protokol](../E18.md) | Astra, High | Astra, High |
| [E19](E19.md) | chodci, zábradlí, ragdolly · [protokol](../E19.md) | Astra, High | Sol, High |
| [E20](E20.md) | provoz, MHD, vrtulník, voda · [protokol](../E20.md) | Astra, High | Astra, Medium |
| [E21](E21.md) | ničení a poškození | Sol, High | Astra, Medium |
| [E22](E22.md) | měřené stavby a mosty | Astra, High (převod), Sol, High (dávky) | Astra, High |
| [E23](E23.md) | grafika B: krajina, voda, noc | Sol, High | Sol, High |
| [E24](E24.md) | grafika C: budovy, auta, počasí | Sol, High | Astra, Medium |
| [E25](E25.md) | tři úseky ulic | Sol, High | Sol, High |
| [E26](E26.md) | vydání | Sol, High | Astra, High |
| [E84](E84.md) | automatické kontroly na GitHubu | Sol, Medium | Sol, Medium |
| [E85](E85.md) | pojistka při chybě za běhu | Sol, High | Astra, Medium |
| [E86](E86.md) | opakovatelný provoz a otisk simulace | Astra, High | Astra, Medium |
| [E87](E87.md) | úklid kódu a pravidla stylu | Sol, Medium | Sol, High |
| [E88](E88.md) | repozitář a podklady pro AI | Sol, Medium | Sol, Medium |
| [E89](E89.md) | rozdělení řízení hry | Astra, High | Astra, High |
| [E90](E90.md) | rozdělení startu hry | Sol, High | Astra, Medium |
| [E91](E91.md) | památky přes společné rozhraní | Astra, High | Astra, High |
| [E92](E92.md) | stav hráče na jednom místě | Astra, High | Sol, High |
| [E93](E93.md) | rozdělení světa a dlaždic | Astra, High | Astra, High |
| [E94](E94.md) | paměť, načítání a závislosti | Sol, High | Astra, Medium |
| [E95](E95.md) | převzetí a závěrečné měření | Sol, High | Astra, High |
| [E96](E96.md) | zvuková zkušebna a jízda autem z nahrávek | Astra, High | Astra, Medium |
| [E97](E97.md) | nárazy, rozbíjení, klakson a siréna z nahrávek | Astra, High | Astra, Medium |
| [E98](E98.md) | tramvaje, trolejbusy a autobusy z nahrávek | Astra, High | Astra, Medium |
| [E99](E99.md) | prostředí, vrtulník, ozvěna a změna tónu z nahrávek | Astra, High | Astra, Medium |
| [E100](E100.md) | zvuky rozhraní, vyvážení a hlasitost po skupinách | Astra, High | Astra, Medium |
| [E101](E101.md) | stromy a zeleň v bohatším malovaném stylu · [protokol](../E101.md) | Astra, High | Astra, Medium |
| [E102](E102.md) | obloha, mraky a sluneční paprsky · [protokol](../E102.md) | Astra, High | Astra, Medium |
| [E103](E103.md) | kontaktní stíny, noční kužely a stopy po smyku · [protokol](../E103.md) | Astra, High | Astra, Medium |
| [E104](E104.md) | skutečné polohy lamp veřejného osvětlení v Plzni · [protokol](../E104.md) | Astra, High | Astra, Medium |
| [E105](E105.md) | nástěnné, podhledové a převěsné lampy veřejného osvětlení v Plzni · [protokol](../E105.md) | Astra, High | Astra, Medium |
| [E106](E106.md) | detail terénu: jemnější maska, přirozené hranice, mokro a sníh na chodnících · [protokol](../E106.md) | Astra, High | Astra, Medium |
| [E107](E107.md) | dlážděné povrchy: chodníky, obrubníky, náměstí a pěší zóny · [protokol](../E107.md) | Astra, High | Astra, Medium |
| [E108](E108.md) | povrch cest a chodníky z OpenStreetMap (data) · [protokol](../E108.md) | Sol, High | Astra, Medium |
| [E109](E109.md) | ostré pěšiny a cesty · [protokol](../E109.md) | Astra, High | Astra, Medium |
| [E110](E110.md) | chodníky podle mapy bez zdvojení · [protokol](../E110.md) | Astra, High | Astra, High |
| [E111](E111.md) | hustší a přirozenější tráva · [protokol](../E111.md) | Astra, High | Astra, Medium |
| [E112](E112.md) | zeleň a zpevněné plochy ve městě podle ortofota · [protokol](../E112.md) | Astra, High | Astra, Medium |
| [E113](E113.md) | stromy podle výškového modelu a leteckého snímku · [protokol](../E113.md) | Astra, High | Astra, Medium |
| [E114](E114.md) | stromy z výšky šetrněji · [protokol](../E114.md) | Astra, High | Astra, Medium |
| [E115](E115.md) | dva pohledy kamery, dotykové přiblížení a uložení volby | Sol, High | Astra, High |
| [E116](E116.md) | rychlé srovnání a nastavení kamery | Sol, High | Sol, High |
| [E117](E117.md) | výhled přes budovy a mosty | Astra, High | Astra, High |
| [E118](E118.md) | herní ovladač | Astra, High | Astra, High |
| [E119](E119.md) | plné rozlišení v Ultra a samostatná volba adaptace · [protokol](../E119.md) | Sol, High | Sol, High |
| [E120](E120.md) | 2D mapa: ikony, filtry vrstev, hledání ulic a rychlé kategorie · [protokol](../E120.md) | Sol, High | Astra, Medium |
| [E121](E121.md) | 2D mapa: bohatá karta místa (rekordy, odjezdy MHD, zajímavosti) a náhled trasy · [protokol](../E121.md) | Sol, High | Astra, Medium |
| [E122](E122.md) | 2D mapa: objevování území, postup po obcích a tlačítko „Překvap mě“ · [protokol](../E122.md) | Sol, High | Astra, Medium |
| [E123](E123.md) | 2D mapa: živá MHD všech linek PMDP a policejní hlídky při pronásledování · [protokol](../E123.md) | Astra, High | Astra, Medium |
| [E124](E124.md) | 2D mapa: rychlý přesun na objevená místa, aktivity a garáž · [protokol](../E124.md) | Astra, High | Astra, High |
| [E125](E125.md) | 2D mapa: letecký podklad z existujícího ortofota ČÚZK · [protokol](../E125.md) | Sol, High | Astra, Medium |
| [E126](E126.md) | opravy přechodů, stavů, ovládání a akutních regresí (Slovanská, zvuk, pauza, dotyk, vrtulník) · [protokol](../E126.md) | Astra, High | Astra, High |
| [E127](E127.md) | zelené noční testy, zácpy v provozu, mimoúrovňová křížení a pravidla MHD/přechodů | Astra, High | Astra, High |
| [E128](E128.md) | fyzika Jolt, pocit z jízdy, elektrokolo, vrtulník, chodci a 120Hz interpolace | Astra, High | Astra, High |
| [E129](E129.md) | přehledné Nastavení, herní potvrzovací dialogy, mobilní HUD a gamepad popisky | Sol, High | Astra, Medium |
| [E130](E130.md) | výkon 60 FPS (Ultra a špička), prostorová mřížka provozu, GC pauzy a rychlejší start | Astra, High | Astra, High |
| [E131](E131.md) | zvukové a vizuální dočištění, úklid starých větví a aktualizace dokumentace | Sol, High | Astra, Medium |
| [E132](E132.md) | skutečné počasí v Plzni z Open-Meteo · [protokol](../E132.md) | Claude | Claude |

E16 může přijít kdykoli po E13. Ostatní etapy jdou v uvedeném pořadí. E88 může přijít kdykoli
po E84, E92 až po E89 a E90. Před E87 a E89–E93 nesmí běžet jiná větev s velkými zásahy do `src/`. E108 mění jen
data a může běžet souběžně s E107. E111 a E112 mohou přijít kdykoli po E106. E125 může přijít kdykoli po E120 (doporučeno po E124). E129 může přijít kdykoli po E126 (doporučeno po E128).

## Univerzální zpráva (doporučeno)

Tuhle zprávu vkládej do Codexu pořád dokola. Codex si sám zjistí, která etapa je na řadě,
řekne ti, jaký model k ní patří, a po etapě se zastaví.

```text
Pokračuj v implementaci plánu Grand Tour Pilsen.

1. Přečti si AGENTS.md, docs/plan-presnost-a-vzhled.md a docs/codex/README.md.
   U etap E84–E95 si přečti i docs/plan-refaktorizace-po-auditu.md, u etap E126–E131
   i docs/plan-doladeni-hry.md a docs/audit-2026-12-04.md.

2. Zjisti, kde jsme:
   - Když jsi na větvi etapa/Exx, pokračuj v této etapě. Hotové kroky zjisti z historie
     commitů a z docs/codex/stav.md a ověř je testy.
   - Když jsi na main, vezmi první etapu z tabulky v docs/codex/README.md, která v main
     ještě nemá protokol docs/Exx.md, a založ pro ni větev etapa/Exx.
   - U etap E115–E118 zakládej větev další etapy z předchozí místně ověřené větve.
     Pro ostatní etapy platí, že hotová předchozí etapa už musí být sloučená do main.

3. Než začneš pracovat, napiš mi v pár větách:
   - kterou etapu budeš dělat a co v ní vznikne,
   - jaký model a úroveň uvažování pro ni doporučuje tabulka,
   - co ode mě budeš potřebovat (rozhodnutí, fotky, měření).
   Potom počkej, až napíšu „pokračuj“.

4. Proveď etapu podle docs/codex/Exx.md: krok za krokem, po každém kroku dotčené testy
   a commit. Pracuj jen na této jedné etapě.

5. Když chybí nástroj nebo internet, nebo narazíš na rozhodnutí, které zadání neřeší,
   zastav se a zeptej se mě. Nic neobcházej a nesnižuj očekávání testů.

6. V docs/codex/stav.md veď jen rozpracovanou etapu, její větev, hotové a zbývající
   kroky, otevřené otázky a poslední výsledky testů. Dodrž limit 10 000 bajtů.
   Po uzavření etapy přesuň její shrnutí na začátek docs/codex/historie.md. Když ti dojde kontext nebo čas, zapiš stav, commitni a napiš
   mi, ať můžu pokračovat stejnou zprávou.

7. Na konci etapy:
   - napiš protokol docs/Exx.md, aktualizuj README a katalog a spusť všechny testy,
   - připrav pull request do main (u etap E115–E118 společně až po E118),
   - česky a bez žargonu mi napiš, co se změnilo, co mám ve hře vyzkoušet (podle části
     „Kontrola pro autora“) a kterým modelem mám udělat kontrolu.
   Další etapu nezačínej.
```

**Postup s univerzální zprávou:**

1. **Zahájení:** založ v Codexu nový úkol nad `main` (nebo nad větví `etapa/Exx`, když
   pokračuješ v rozdělané etapě) a vlož zprávu.
2. **Volba modelu:** Codex napíše, která etapa je na řadě a jaký model k ní patří. Když máš
   zvolený jiný, přepni ho. Pokud to v běžícím úkolu nejde, spusť úkol znovu se správným
   modelem. Pak napiš „pokračuj“.
3. **Kontrola:** po dokončení vyzkoušej hru podle seznamu, který ti Codex napíše, a nech
   udělat kontrolu šablonou „Kontrola etapy“ níže.
4. **Sloučení:** když je všechno v pořádku, slouč pull request do `main` a začni znovu od
   kroku 1. Etapy E115–E118 mají společné sloučení až po E118.

Soubor `docs/codex/stav.md` si Codex vytvoří při první etapě. Kdykoli v něm uvidíš, kde se
zrovna nachází.

**Cloud Codexu:** agent tam ve výchozím nastavení nemá internet. Do instalačního skriptu
prostředí (ten internet má) proto vlož:

```bash
npm ci
python3 -m pip install -r tools/requirements.txt
npx playwright install --with-deps chromium
```

## Další šablony zpráv

Tyto šablony se hodí, když chceš konkrétní etapu, kontrolu nebo opravu chyby.

**Zahájení konkrétní etapy** (vlož do nové konverzace v Codexu):

```text
Proveď etapu E15 podle docs/codex/E15.md. Nejdřív si přečti AGENTS.md, plán a zadání.
Založ větev etapa/E15, postupuj po krocích ze zadání a po každém kroku spusť testy a
udělej commit. Když narazíš na rozhodnutí, které zadání neřeší, zeptej se mě. Na konci
napiš protokol docs/E15.md a česky mi shrň, co mám ve hře vyzkoušet.
```

**Pokračování** po přerušení nebo vyčerpání limitu:

```text
Pokračuj v etapě E15 podle docs/codex/E15.md. Zjisti z historie větve etapa/E15, které
kroky jsou hotové, ověř je testy a pokračuj dalším krokem.
```

**Kontrola etapy** (nová konverzace, model podle tabulky):

```text
Zkontroluj etapu E15 na větvi etapa/E15 proti docs/codex/E15.md. Projdi všechny změny od
odbočení z main, spusť všechny testy a ověř každé kritérium přijetí. Vypiš očíslované nálezy
seřazené podle závažnosti, u každého místo v kódu a důvod. Nic neopravuj.
```

Potom do konverzace, kde etapa vznikla, napiš: `Oprav nálezy 1, 2 a 4 z kontroly. Ostatní
zapiš do protokolu jako známé odchylky.`

**Hlášení chyby:**

```text
Chyba ve hře (větev etapa/E18): Co jsem udělal: … Co se stalo: … Co jsem čekal: …
Kde na mapě: … Prohlížeč a zařízení: … (přikládám snímek obrazovky).
Semínko z panelu Měření (pokud je vidět) …
Najdi příčinu, napiš test, který chybu zachytí, oprav ji a ověř, že test prochází.
```

**Sloučení:** když kontrola i tvoje vyzkoušení dopadnou dobře, napiš: `Připrav sloučení
větve etapa/E15 do main: aktualizuj ji z main, spusť všechny testy a otevři pull request.`

## Jak vyzkoušet etapu

1. Na Macu spusť `Spustit hru.command` (otevře http://localhost:5173), nebo v terminálu
   `npm ci` a `npm run dev`.
2. Projdi body z části **Kontrola pro autora** v zadání etapy.
3. Výkon změř podle postupu z E13 na počítači a na telefonu. Telefon otevře hru přes adresu,
   kterou vypíše `npm run dev` (stejná Wi-Fi), nebo přes nasazený náhled.
4. Co nefunguje, nahlas šablonou „Hlášení chyby“.

## Obsah zadání

Každé zadání má stejné části:

- **Cíl**
- **Výchozí stav**: konkrétní soubory a funkce
- **Rozsah a mimo rozsah**
- **Postup**: kroky, každý končí commitem
- **Technické poznámky**: ověřená API a známé pasti
- **Testy a ověření**
- **Kritéria přijetí**
- **Výstupy**
- **Kontrola pro autora**: co vyzkoušet ve hře bez čtení kódu
