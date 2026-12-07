# Kontroly před odesláním změn

[Plán oprav po auditu](plan-oprav-po-auditu.md) · [Stav jednotlivých etap](codex/stav.md)

Příkaz `npm run lint` spustí stejnou kontrolu JavaScriptu jako GitHub Actions.
Zápis zdrojů, testů a nástrojů sjednotí `npm run format`. Výsledek ověří `npm run format:check`.
Nástroj `node tools/code_metrics.mjs` vypíše velikost a složitost herního kódu ve formátu JSON.
[Srovnání před a po E87, testy a výkon](E87.md) · [Způsob měření](E87/mereni-kodu.md)

[Audit hry z 25. listopadu 2026](audit-hry-2026-11-25.md) uvádí ověřené chyby, nedodělky a měření výkonu.
[Plán oprav po auditu](plan-oprav-po-auditu.md) řadí opravy do šesti etap a popisuje, jak je převzít ve hře.

Výchozí pohledy, měření práce snímku a rozpočet vykreslování jsou v
[protokolu E13](E13.md). Panel výkonu v režimu `?debug&adapt=0` otevřeš klávesou
F9 nebo tlačítkem **Měření**. [Návod pro počítač a telefon](E13/mereni-na-zarizeni.md).
Postup závěrečného měření práce snímku, startu a úklidu paměti na MacBooku (jízda, ranní špička, let, osm pohledů, srovnání dvou sestavení) je v [protokolu E130](E130.md) a ve [výchozím měření](E130/vychozi-mereni.md).

Pro zkoušku zotavení otevři adresu hry s `?debug&chyba=jednorazova` a spusť hraní.
První snímek vyvolá chybu a hra pokračuje. S `?debug&chyba=trvala` začnou po třech sekundách
opakované chyby. Hra se zastaví a nabídne **Načíst znovu** z posledního uložení.
V dialogu můžeš rozbalit **Podrobnosti** a zkopírovat výpis chyb. [Ověření E85](E85.md)

Přidej `?debug&seed=42` a v panelu **Měření** najdeš semínko 42. Když parametr vynecháš,
hra při startu vybere nové semínko. Číslo přilož k hlášení chyby. V testech se stejným
semínkem, stejnými povely a pevným krokem se průběh hry přesně zopakuje. Při běžném
hraní ho ovlivňují rozdílné délky snímků a okamžiky stisku. [Otisk simulace E86](E86.md)

[E14 aktualizuje three.js na 0.187.0](E14.md), zachovává stávající vykreslování
a doplňuje hlídání vlastních materiálů. [Osm porovnání před a po](E14/snimky.md)
ukazuje jen drobné rozdíly ve stínech. Rozpočet nově započítává i stínový průchod,
limit +10 % zůstává. Autor v obou ručních měřeních dosáhl přibližně 60 FPS bez
pozorovaného zadrhávání; vyšší některé časy a mírné překročení meze GPU jsou
popsané v [měření E14](E14/mereni.md).

[E15 převádí hru na WebGPU](E15.md). Od 1. 12. 2026 hra běží [jen přes WebGPU](jen-webgpu.md).
Prohlížeč bez WebGPU místo hry ukáže vysvětlení; záložní WebGL 2 ani přepínač
`?renderer=webgl` už nejsou.
[Porovnání osmi pohledů na obou cestách](E15/snimky.md).

[E16 přidává letecké snímky otevřené krajiny](E16.md). Snímky ČÚZK z roku 2025
se načítají po malých blocích podle polohy a jsou sladěné s malovaným vzhledem hry.
V nastavení je vypneš volbou **Letecké snímky krajiny** nebo adresou s `?orthophoto=0`.
[Srovnání pole u Rokycan a údolí Klabavy](E16/overeni-pilotu.md).

[E17 mění světlo a obraz](E17.md). Slunce a obloha sledují datum a čas v Plzni,
sklo a lak aut odrážejí okolí, v noci září lampy a okna a ráno nad řekami leží opar.
Po vjezdu do Valíku se na střední a vyšší kvalitě obraz postupně přizpůsobí tmě.
V menu **Nastavení → Kvalita grafiky** můžeš vybrat jednu ze čtyř předvoleb. Výchozí
volba **Automaticky** přizpůsobí kvalitu zařízení podle prvních deseti sekund hraní.

[E18 přidává odpružení, pneumatiky a automatickou převodovku auta](E18.md).
V **Nastavení → Řízení** si zvolíš arkádový nebo realistický režim. V arkádovém autě se rychleji rozjedeš,
snáz zatočíš v městské rychlosti a po puštění plynu auto postupně zpomalí. Klávesa **R**
vrátí auto na nejbližší silnici. Pokud hru uložíš za volantem, při návratu
najdeš stojící auto na uloženém místě. V režimu `?debug` zobrazí **F8** povrchy pro
fyziku a **F9** měření včetně otáček a prokluzu jednotlivých kol.

[E19 přidává fyzikální chůzi a pády postav](E19.md). Pěšky vyjdeš schod,
přejdeš most po chodníku nebo vystoupíš z vrtulníku na střeše. Na Švédském
i Wilsonově mostě tě zastaví kamenná zídka. Při sražení autem postava padne
ve směru nárazu a zase vstane. Volba **Nastavení → Fyzikální pády postav**
se zachová i při dalším spuštění hry.

V E20 můžeš autem odstrčit zaparkovaný vůz nebo pocítit náraz tramvaje. Vrtulník při dlouhém přímém letu dosáhne přibližně 300 km/h. Když sjedeš autem do Radbuzy u Wilsonova mostu, vůz chvíli plave, nabere vodu a dosedne na mělčinu. Můžeš vystoupit a doplavat ke břehu. [Protokol E20, snímky a zkoušky ve hře](E20.md).

Při zkoušce ranní špičky lze sledovat, které auto nebo linka MHD zadržuje další účastníky. [Výsledky pokusu s rozjezdem a postup pro sledování kolon](E20/rozjezd-a-kolony.md).

Na vývojové větvi E21 reagují na náraz také lampy, dopravní značky, semafory a zábradlí. Auto se promáčkne v místě nárazu a může ztratit díl. Garáž si pamatuje poškození vlastního vozu a umí ho opravit. [Protokol E21 a snímky](E21.md).

Na větvi E22 mají Wilsonův most a vybrané lávky a železniční mosty půdorys podle městského měření. Na nábřeží a ve svazích přibyly zdi, pilíře a protihlukové stěny. U vody se vykreslují čtyři části jezů. Měřenou vrstvu lze vypnout parametrem `?structures=0`. [Srovnávací snímky, inventura a ověření E22](E22.md).

Regresní testy kolizí, terénu, silničního grafu a distribuovaných dat:

```bash
npm test
```

Testy přípravy dat (po instalaci Python závislostí uvedených níže):

```bash
npm run test:python
```

Testy hry v Chromiu ověřují chůzi, mapu a navigaci, auto, vrtulník, rozvoz oběma způsoby,
taxi, nákup, opravu a uložení vlastního auta, přestup z tramvaje na autobus, trolejbus,
noční spoj s výstupem na kraji mapy, směny na všech třech typech vozidel, uložení postupu
a mobilní dotykové ovládání. Používají debug režim pro
řízený čas a přesun k interakcím; mobil je emulovaný, nejde o měření výkonu telefonu.

```bash
npx playwright install chromium
npm run build
npm run test:e2e -- --trace off
```

Testy si samy spustí lokální server nad `dist/`. Jediný projekt `webgpu` zkouší hru
v softwarovém WebGPU (SwiftShader). Na Linuxu bez obrazovky spouštěj testy s virtuální
obrazovkou: `xvfb-run -a npm run test:e2e -- --headed --trace off`. Pro místní spuštění
základních zkoušek přidej `--grep @zaklad`.

Kontroly projektu spouštíme místně před nahráním změn na GitHub. Pro ověření
kompatibility spusť na Node.js 20.19, 22.12 a 24 příkazy `npm ci`, `npm test`,
`npm run test:python`, `python3 -m py_compile tools/*.py`,
`npm audit --audit-level=moderate` a `npm run build`. Testy JavaScriptu zahrnují
i odkazy v dokumentaci. Prohlížečové testy spusť na Node.js 24 podle postupu výše.
Snímky při selhání najdeš
v místní složce `test-results/`.
