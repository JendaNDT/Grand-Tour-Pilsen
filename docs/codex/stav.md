# E130 · Výkon vykreslení a rychlost startu

Etapa E130 pokračuje podle [zadání](E130.md). Výchozí hra je `721f1fe` po sloučení E128 a E129. Měření na MacBooku 5. 12. 2026 proběhlo nad produkčním sestavením.

## Výchozí měření

Revize `9a250af` obsahuje [výchozí měření na MacBooku, postup opakování a snímky](../E130/vychozi-mereni.md). Při jízdě v Ultra vyšlo P95 práce GPU 20,97 ms a přípravy obrazu 7,4 ms. V ranní špičce na Klatovské se 40 fyzikálními auty to bylo 23,40 a 10,1 ms. Rozpočty jsou 12 ms pro GPU a 6 ms pro přípravu. Z jednotlivých efektů vyšly jako první na řadu odrazy vody.

## Krok 1 · Obrazové efekty a mraky

- Odrazy vody v Ultra se počítají jen v pixelech hladiny. U Wilsonova mostu byl zároveň opraven chybějící odraz (`d64ec0a`).
- Sluneční paprsky se počítají v polovičním rozlišení před časovým vyhlazením (`4f2e412`).
- Kontaktní stíny zůstávají v plném rozlišení. Krok směrem ke slunci už nepotřebuje převádět každý vzorek mezi prostorem kamery a obrazem (`2796c62`).
- Při propustnosti pod 1 % končí výpočet uvnitř hustého mraku (`68a2c96`).
- Barevná tabulka při svítání a západu nyní sleduje součet změn od posledního přepočtu. Při přechodu na čistou denní, soumrakovou nebo noční tabulku se její barvy použijí přesně.

[Podrobná měření, omezení a snímky všech částí kroku 1](../E130/krok-1.md)

Za čtyři herní hodiny svítání klesl počet přepočtů z 22 153 na 254, při západu z 22 125 na 254. Největší rozdíl oproti přesné tabulce při minutových kontrolách činil jeden stupeň z 255. Při desetisekundové jízdě za soumraku byl medián 58,5 FPS v obou verzích a GPU stále překračuje rozpočet 12 ms.

Místně prošlo 766 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo 19 cílených a všech 15 základních scénářů. Nová kontrola barev prošla na hardwarovém i softwarovém WebGPU.

Krok 1 je dokončený. Následuje krok 2, nejprve omezení opakovaného čtení textur při kreslení terénu. Další části kroku se týkají trávy, značek, stromů a lamp. Poté zbývá práce na provozu, paměti, startu hry a 2D mapě a závěrečné měření celé etapy.
