# E130 · Výška země při vystupování

Místní porovnání 6. 12. 2026 na MacBooku s M4 proti revizi `d91a1f8`. Hra při přípravě kolizních dlaždic vytvoří v Joltu jeden paprsek, záznam zásahu, nastavení a čtyři filtry. Každý dotaz nejprve aktualizuje okolní dlaždice, nastaví počátek paprsku a vyprázdní předchozí zásah. Paprsek nadále začíná 70 cm nad zadanou výškou a hledá nejbližší pevnou plochu do hloubky 1,7 m. Při minutí vrátí vstupní výšku. Všech sedm objektů se uvolní spolu s fyzikálním světem. Samostatné světy minihry, které nemají městské dlaždice, tuto sadu nevytvářejí.

## Most, tunel a střecha

V místním Chromiu s hardwarovým WebGPU jsme ve dvou produkčních sestaveních zvolili střed Wilsonova mostu, střed tunelu a plochou střechu. Po načtení kolizí jsme na každém místě zavolali herní dotaz 600krát. Vodorovná poloha se průběžně měnila a vstupní výška postupně střídala čtyři odstupy od povrchu (+0,35, +8, −0,5 a −4 m).

Na každém místě obě verze zaznamenaly přesně 300 zásahů a 300 minutí. Všech 1 800 výsledných výšek bylo číselně totožných. Při předání paprsku fyzice jsme spočítali různé objekty použité jako argumenty dotazu. Původní verze jich předala 12 600, nová opakovaně použila stejných sedm.

## Čas dotazu

V Node.js s projektovým sestavením Joltu jsme použili dvě podlaží vzdálená čtyři metry a 256 poloh, z nichž polovina měla podlahu v dosahu. Obě verze jsme nejprve porovnali ve všech polohách a zahřáli 20 000 voláními. Každý měřený běh pak provedl 100 000 dotazů bez dostavby dlaždic.

| Průměr na jeden dotaz | Před 1 | Po 1 | Po 2 | Před 2 |
| --- | ---: | ---: | ---: | ---: |
| Mikrosekundy | 1,41 | 0,30 | 0,31 | 1,42 |

V této sestavě klesl čas jednotlivého dotazu přibližně o 78 %. Hra jej používá při vystupování, sesedání z kola a vstávání po pádu.

## Místní kontroly

Prošlo všech 795 testů JavaScriptu a 21 vybraných scénářů v Chromiu s WebGPU. Nový test střídal podlahy ve výšce 0 a 4 m, prostor mimo obě podlahy i prostor mezi nimi. Zábradlí půl metru nad spodní podlahou do výsledku nevstoupilo. Test sledoval i všech sedm argumentů dotazu a ověřil, že se po skončení fyziky každý uvolnil právě jednou.

V prohlížeči prošly výstup na mostě a v tunelu, výstup z vrtulníku na střeše, sesednutí z kola, pád jezdce i vystoupení z převráceného auta. Prošly lint, kontrola formátu i produkční sestavení. Sestavení dál upozorňuje na balík JavaScriptu nad 900 kB.

## Běžná jízda

Při desetisekundové jízdě městem ve vysoké předvolbě, za jasna v 10 hodin, měřil `tools/measure_map.mjs` s volbami `--camera=car-behind --paced --allocations` práci snímku v rozlišení 1 920 × 1 080 bodů.

| Verze | Dráha (m) | Snímky/s | Snímky nad 50 ms | Fyzika P95 (ms) | Logika P95 (ms) | Příprava P95 (ms) | GPU P95 (ms) | Nejdelší úklid paměti (ms) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Před | 103 | 59,2 | 1 | 0,6 | 2,1 | 6,6 | 13,30 | 1,51 |
| Po | 104 | 59,3 | 1 | 0,7 | 1,9 | 6,2 | 14,02 | 1,13 |

Běžná jízda vyšla v obou verzích podobně. Příprava obrazu a práce GPU v obou bězích přesahovaly cílových 6 a 12 ms. Jedna dvojice jízd nestačí k určení vlivu úpravy na plynulost.
