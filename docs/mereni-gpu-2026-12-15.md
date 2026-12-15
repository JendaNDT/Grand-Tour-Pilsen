# Měření grafické karty po E144 (15. 12. 2026)

Doplňuje protokol [E144](E144.md), který měřil dav realistických postav jen na softwarové grafice
v cloudu (2–4 snímky za sekundu, čas GPU nezměřený). Realistické postavy jsou od E144 výchozí,
proto se měření na skutečné grafice pořídilo dřív, než další etapa přidá další postavy (E145).

## Podmínky

- MacBook Air autora s čipem **Apple M4** (grafika 8 jader, Metal 4), macOS 27.2.1, **Chromium
  159.0.8154.6** z Playwrightu 1.65.1, WebGPU přes Metal, okno 1920 × 1080, poměr bodů 1, bez svislé
  synchronizace.
- Sestavení hlavní větve `3f86d21` (E144 sloučená), `npm ci` a `npm run build`, server `vite preview`.
- Nástroj [tools/measure_map.mjs](../tools/measure_map.mjs) `--camera=foot-behind --dav`: hrdina stojí
  na náměstí Republiky a před ním stojí chodci předvolby 3–95 m daleko (32 na vysoké, 20 na střední),
  17. 11. 2026 v 10:00, `seed=1729`, 10 s vzorek po startu.
- Porovnává se výchozí hra (realistické postavy) s `?postava=stylizovana` (postavy E137). Tři kola,
  v každém kole se pořadí verzí střídá. Předvolby **vysoká** (počítač) a **střední** (telefon ji
  dostává automaticky).

## Výsledky

Hodnoty jsou rozsahy tří kol. „Práce snímku“ je logika a příprava vykreslení na procesoru,
„GPU“ je čas grafické karty z časových značek ve hře.

### Vysoká předvolba, 32 chodců

| Měření | Realistické (E144) | Stylizované (E137) |
| --- | --- | --- |
| snímky za sekundu | 109,2–110,4 | 109,2–109,8 |
| snímek p95 | 10,9–11,0 ms | 11,9–14,1 ms |
| nejdelší snímek | 55,9–57,8 ms | 57,3–59,2 ms |
| snímky nad 50 ms za 10 s | 3–4 | 3–4 |
| práce snímku, medián / p95 | 8,6–8,8 / 10,4–10,5 ms | 8,5–8,7 / 11,4–12,4 ms |
| logika p95 (rozpočet 2 ms) | 1,5–1,8 ms | 1,5–2,0 ms |
| příprava vykreslení p95 (rozpočet 6 ms) | 9,1–9,4 ms | 9,1–9,5 ms |
| GPU medián / p95 (rozpočet 12 ms) | 8,8–9,3 / 9,8–13,2 ms | 8,7–9,2 / 12,8–13,0 ms |
| vykreslovací volání | 747–780 | 807–849 |
| trojúhelníky | 1 052 790–1 069 912 | 1 170 562–1 191 150 |
| nejdelší složení jedné postavy L0 | 1,5 ms | — |
| studený start hry | 8,2–8,9 s | 8,1–8,8 s |

GPU má na vysoké předvolbě jen 22–25 vzorků za 10 s (nástroj chce 30), hodnoty p95 jsou proto
orientační. Mediány obou verzí se liší méně než jednotlivá kola mezi sebou.

### Střední předvolba, 20 chodců

| Měření | Realistické (E144) | Stylizované (E137) |
| --- | --- | --- |
| snímky za sekundu | 226,9–237,5 | 226,3–234,6 |
| snímek p95 | 5,1–5,3 ms | 5,2–5,5 ms |
| nejdelší snímek | 55,5–71,7 ms | 54,9–74,8 ms |
| snímky nad 50 ms za 10 s | 1–2 | 1–3 |
| práce snímku, medián / p95 | 3,8–4,0 / 4,9–5,1 ms | 3,9–4,0 / 4,9–5,2 ms |
| příprava vykreslení p95 | 3,9–4,1 ms | 4,0–4,2 ms |
| GPU medián / p95 (408–471 vzorků) | 3,7–3,8 / 4,0–4,8 ms | 3,7 / 3,9–5,0 ms |
| vykreslovací volání | 500–506 | 522–528 |
| trojúhelníky | 697 338–699 768 | 747 080–749 304 |
| nejdelší složení jedné postavy L0 | 1,4–1,5 ms | — |
| studený start hry | 7,3–8,2 s | 7,4–7,9 s |

### Zkušební běh

Úplně první běh na čerstvém sestavení (vysoká, před třemi koly) měl u realistických postav jeden
snímek 218,7 ms a 5 snímků nad 50 ms, stylizované ve stejném běhu 56,5 ms. Ve všech dalších šesti
bězích realistických postav už nejdelší snímek nepřesáhl 72 ms. Nejspíš jde o jednorázový překlad
nového materiálu postav grafickým ovladačem, který si macOS pamatuje mezi spuštěními. Hráč by to
mohl vidět jako jedno krátké zaškobrtnutí při prvním spuštění po aktualizaci.

## Závěr

- **Realistické postavy hru na skutečné grafice nezpomalují.** Snímky za sekundu, práce snímku i čas
  GPU jsou v rozptylu měření stejné jako u postav E137. Vykreslovacích volání je o 3–9 % a trojúhelníků
  o 7–10 % méně, jak ukázal už cloud.
- **Složení postavy L0 trvá na M4 nejvýš 1,5 ms**, tedy pod rozpočtem logiky 2 ms. Hodnoty 1,6–7,6 ms
  (první až 22–44 ms) z E144 pocházejí z cloudu, kde běží i výpočty pomaleji. Skládání po částech
  nebo ve Workeru není na tomto stroji potřeba.
- Snímky nad 50 ms (1–4 za 10 s) a příprava vykreslení nad 6 ms na vysoké předvolbě jsou stejné
  u obou verzí postav. Nezpůsobila je E144; příprava vykreslení přesahovala rozpočet už při měření E139.
- **Telefon změřený není.** Na střední předvolbě má M4 velkou rezervu (přes 220 snímků za sekundu),
  telefon je ale výrazně slabší. Zbývá vyzkoušet hru na telefonu ručně (bod 7 kontroly v E144).

Surové výsledky (JSON) zůstaly na stroji autora ve složce `mereni/e144-vysledky`, spolu se skriptem
`mereni/e144-mereni.sh`, který měření opakuje.
