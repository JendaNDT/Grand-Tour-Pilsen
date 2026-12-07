# E130 · Ukončení fyziky vozů MHD, dlaždic a vybavení ulic

Místní porovnání 6. 12. 2026 v Chromiu s WebGPU na Linuxu proti revizi `b1312e7`, tedy po úklidu okolního provozu.

Při odchodu ze stránky hra po uložení postupu ukončí všechny fyzikální správce jedním voláním. Každý správce se při vzniku zapíše do fyzikálního světa. Svět při ukončení dává pokyn všem zapsaným a opakované volání je bezpečné.

- **Vozy MHD** ruší těleso každého článku soupravy a uvolní dva pomocné objekty Joltu.
- **Kolizní dlaždice** zruší kolizní sítě všech načtených dlaždic. Dotaz pro výstup z vozidla zůstává fyzikálnímu světu a uvolní se s ním.
- **Zábradlí a zátarasy** zruší své sítě i uvolněné díly. Stav rozbití zůstává v evidenci světa.
- **Lampy a dopravní značky** zruší stojící těla i úlomky a uvolní pomocné objekty právě jednou.

## Počty těles při odchodu ze hry

Postup byl stejný jako v [měření okolního provozu](konec-provozu.md): startovní scéna po 60 krocích simulace, nízká, vysoká a znovu nízká předvolba, jasno, 9. 11. v 10 hodin. Do světa jsme navíc vložili umělou tříčlánkovou tramvaj před hráčem, protože skutečná MHD na začátku hry nemusí být v dosahu kolizí. Počty jsou živá tělesa přímo z Joltu v okamžiku události `pagehide`.

| Předvolba | Těles před odchodem | Těles po odchodu, původní verze | Těles po odchodu, nová verze |
| --- | ---: | ---: | ---: |
| Nízká | 1 310 | 1 307 | 2 |
| Vysoká | 1 311 | 1 307 | 2 |
| Nízká znovu | 1 310 | 1 307 | 2 |

Před odchodem patřilo správcům 3–4 tělesa provozu, 3 články MHD, 15 kolizních sítí dlaždic, 15 sítí zábradlí, 761 lamp a jejich dílů a 511 dopravních značek a jejich dílů. Původní verze uvolnila jen provoz. Nová verze uvolnila všech šest skupin a evidence každého správce skončila prázdná.

Po odchodu zůstala v nové verzi dvě tělesa, která nepatří žádnému z těchto správců. Jejich původ jsme nezjišťovali. Počty vyjadřují živá fyzikální tělesa, paměť celého procesu prohlížeče jsme neměřili.

## Kontroly

- Nové zkoušky v Node ověřují odstranění těles, vyprázdnění evidence a uvolnění každého pomocného objektu právě jednou při opakovaném volání i při zrušení celého světa. Pokrývají MHD, zábradlí se zátarasem, dlaždice, lampy a ohnutou značku.
- Zkouška v prohlížeči po odchodu ověří všech šest skupin najednou a že uložená částka zůstala.
- Prošlo všech 805 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení.
- V Chromiu s WebGPU na Linuxu prošla paměťová zkouška E93 (trojí cesta do Dobříva a zpět), minutový otisk simulace, zastavení po chybě, všech devět zkoušek ukládání včetně nové a 15 základních scénářů. Spouštěli jsme je s limitem 300 s jako na GitHubu. Při výchozím limitu 90 s paměťová zkouška vypršela v druhém kole, protože softwarové vykreslování je pomalé.
- Tři zkoušky ukládání (obnovení stránky a dvě předání mezi kartami) vypršely na limitu 90 s stejně i na revizi `b1312e7` bez těchto úprav. S limitem 300 s prošly.

## Čtení kol ve fyzice aut

Ve `vehicle.js` se smyk, vzduch a počet dotyků kol počítají smyčkou místo `filter`, `map` a `reduce`. Auto tak v každém kroku fyziky nevytváří dočasná pole. Nová zkouška projede 300 kroků jízdy včetně zatáčení na plný plyn a v každém kroku porovná všechny tři hodnoty s původním zápisem. Zároveň ověří, že se nad poli kol už nevolají `filter`, `map`, `reduce` ani `every`. Otisk simulace po minutě jízdy zůstal beze změny.

`ai-driver.js` jsme neupravili. Funkce `driveRoute` vrací malý objekt, který volající ukládá do `physical.input` a příště předává zpět. Jeho opětovné použití by mohlo přepsat vstup, který hra sdílí s hráčem při předání auta. Přínos by byl nepatrný, proto navrhujeme ponechat stávající stav.
