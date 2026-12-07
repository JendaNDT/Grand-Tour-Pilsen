# E130 · Výkon vykreslení a rychlost startu

Etapa E130 pokračuje podle [zadání](E130.md). Výchozí hra je `721f1fe` po sloučení E128 a E129. Měření na MacBooku 5. 12. 2026 proběhlo nad produkčním sestavením.

## Výchozí měření

Revize `9a250af` obsahuje [výchozí měření na MacBooku, postup opakování a snímky](../E130/vychozi-mereni.md). Při jízdě v Ultra vyšlo P95 práce GPU 20,97 ms a přípravy obrazu 7,4 ms. V ranní špičce na Klatovské se 40 fyzikálními auty to bylo 23,40 a 10,1 ms. Rozpočty jsou 12 ms pro GPU a 6 ms pro přípravu. Z jednotlivých efektů vyšly jako první na řadu odrazy vody.

## Krok 1 · Obrazové efekty a mraky

Odrazy vody se v Ultra počítají jen v pixelech hladiny, paprsky v polovičním rozlišení. Kontaktní stíny mají levnější vzorkování. Výpočet uvnitř mraku končí pod 1 % propustnosti. Barevná tabulka sleduje změnu od posledního přepočtu: při svítání i západu klesl počet přepočtů z více než 22 tisíc na 254, největší rozdíl barvy byl jeden stupeň z 255. Jízda za soumraku zůstala na 58,5 FPS, GPU překračuje 12 ms. [Měření a snímky](../E130/krok-1.md)

## Krok 2 · Terén, tráva, značky, stromy, lampy

- **Terén:** na hranici povrchů se čte vzorek jen převládajícího povrchu, atlasy filtrují nejvýše osminásobně. Čas GPU kolísal od −1,4 do +0,7 %. [Měření](../E130/teren/mereni.md)
- **Tráva:** trsy mají vlastní geometrii, trojúhelníků ubylo o 63,5–64,3 %, při zastavené kameře klesl přenos z 1 460 200 bajtů na nulu. [Měření](../E130/trava/mereni.md)
- **Značky:** štíty v dlaždici jedním voláním, na náměstí klesl počet volání z 16 na 4. [Měření](../E130/znacky/mereni.md)
- **Stromy:** test průhlednosti jen v zimě, GPU blízkých stromů 0,389 → 0,328 ms. [Měření](../E130/stromy/mereni.md)
- **Lampy:** na náměstí Republiky klesl počet přepočtů poloh z 256 na nulu za snímek. [Měření](../E130/lampy/mereni.md)

Prošlo 775 testů JavaScriptu, lint, formát, sestavení, devět cílených a patnáct základních scénářů. Krok 2 je hotový.

## Krok 3 · Menší práce na procesoru

- **Okolní provoz:** v mřížce 32 m klesl počet prověřených překážek z 122 na 7, čas hledání o 33–35 %. [Měření](../E130/provoz/mereni.md)
- **Výjezdy:** mezi 2 200 výjezdy se současný spočítal jednou místo třikrát, celkový přínos nevyčíslen. [Měření](../E130/vyjezdy/mereni.md)
- **Letecké snímky terénu:** pro čtení bloků stačila jedna plocha místo 33. [Měření](../E130/ortofoto/mereni.md)
- **Kamera:** jeden seznam překážek místo 270 a tři body místo 360. [Měření](../E130/kamera/mereni.md)
- **Úlomky:** výpočtů zorného pole při úklidu 200 těles z 1 100 na 10. [Měření](../E130/ulomky.md)
- **Minimapa:** příprav značek ze 180 na 90. [Měření](../E130/minimapa.md)
- **Směny MHD:** odpadlo 7 200 dočasných seznamů. [Měření](../E130/smeny.md)
- **Ovladač:** pracovních polí místo 28 800 jedno. [Měření](../E130/ovladac.md)
- **Světlomety:** výběr ze 145 aut 4,79 → 0,52 µs. [Měření](../E130/svetlomety/mereni.md)
- **Lampy:** výběr 61 → 29 µs. [Měření](../E130/lampy-vyber/mereni.md)
- **Barvy oblohy:** nových objektů barvy ze 43 200 na nulu. [Měření](../E130/barvy-oblohy/mereni.md)
- **Výška země při vystupování:** objektů Joltu 7 místo 12 600. [Měření](../E130/vystup.md)
- **Ukončení fyziky:** po odchodu ze hry zbyly dvě tělesa místo 1 307. [Provoz](../E130/konec-provozu.md), [MHD, dlaždice a vybavení](../E130/konec-fyziky.md)
- **Kola aut:** smyk, vzduch a dotyky se počítají smyčkou beze změny výsledku. `ai-driver.js` zůstal beze změny, protože sdílí vstup s hráčem.

V Chromiu s limitem 300 s prošly paměťová zkouška E93, otisk simulace a všechny zkoušky ukládání. Při výchozím limitu 90 s vypršely tři zkoušky ukládání, stejně i na `b1312e7`. Krok 3 je hotový.

## Krok 4 · Start, velikost hry a 2D mapa

Revize `60cf03d`, `09266a0`, `9ff3509`. Hra v `dist/` je menší o 3 951 547 bajtů (99 022 073 → 95 070 526), bez `kandidati.mp3` a `graphics-manifest.json`. Balík hry klesl z 2,37 na 1,34 MB, sestavení nevarují. Nízká předvolba nestahuje `canopy-trees.bin`: při startu se stáhne o 2 321 078 bajtů méně (42 199 708 → 39 878 630), vyšší předvolba ji dotáhne při přepnutí. Mapa při tažení neměří text (59,8 → 0 měření na snímek), čas snímku se prokazatelně nezměnil. [Měření a odchylky](../E130/krok-4.md)

Prošlo 818 testů JavaScriptu, lint, formát, kontrola velikosti kódu a sestavení. V Chromiu s limitem 300 s prošlo 29 zkoušek (zvuková zkušebna, všechny mapy, paměť E93, nový přechod kvality se stromy) a znovu všech 15 základních scénářů.

## Krok 5 · Závěrečné měření a protokol

Měřeno na MacBooku s Apple M4 proti výchozí revizi `721f1fe`, protokol je [`docs/E130.md`](../E130.md) se snímky před a po. V Ultra klesl čas GPU při jízdě z 20,77 na 14,68 ms a ve špičce z 22,81 na 15,27 ms, ve vysoké předvolbě zůstal stejný. Příprava obrazu klesla o 3 až 7 %. **Cíle 6 ms a 12 ms nejsou splněny** (příprava vyšla 6,0 až 9,3 ms, GPU 14,2 až 15,3 ms). Počet volání klesl jen o jednotky procent a v Ultra jízdě vzrostl o 7 %. `dist/` je o 3 961 227 bajtů menší než výchozí. Pauzy úklidu paměti 18 ms se nepodařilo vyvolat ani na výchozí revizi. Start se na MacBooku prokazatelně nezrychlil, pomalá síť ale už neořeže volitelné vrstvy.

Otevřené: rozpis času GPU po průchodech a cílové zařízení (telefon).

Závěrečná kontrola: 821 testů JavaScriptu, lint, formát, velikost kódu a sestavení bez varování. V Chromiu prošlo 29 zkoušek včetně paměťové `pamet.spec.js` a 15 základních scénářů `@zaklad`.
