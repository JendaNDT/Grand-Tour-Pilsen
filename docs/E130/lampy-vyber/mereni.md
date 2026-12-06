# E130 · Výběr pouličních lamp

Místní porovnání na MacBooku s M4 dne 6. 12. 2026 proti revizi `06961eb`. Při noční aktualizaci hra prochází lampy přímo v načtených dlaždicích. Pro každou grafickou předvolbu si vyhradí jen tolik pracovních míst, kolik lamp může rozsvítit. Jakmile jsou obsazená, další lampa vstoupí do výběru jen tehdy, když leží blíž než dosud nejvzdálenější. Při stejné vzdálenosti rozhoduje původní pořadí.

## Pohyb přes hranice dlaždic

V Chromiu s hardwarovým WebGPU jsme načetli okolí náměstí Republiky v Ultra, za jasna ve 22 hodin. Okolí obsahovalo 149 dlaždic a 4 504 lamp. Kamera postupně zaujala 384 různých poloh a výšek v okolí rohu dlaždice. Při každém přepočtu obě sestavení vybrala stejných 256 lamp ve stejném pořadí. Shodovaly se polohy, jas, viditelnost, vzdálenost postupného zhasínání i počet a umístění světelných kuželů. Původní verze při těchto přepočtech předala kuželům 384 různých seznamů, nová opakovaně použila jeden.

Snímky mají 1 280 × 720 bodů. Po dekódování JPEG byl průměrný absolutní rozdíl barevné složky 0,43 na stupnici 0–255. [Náměstí před úpravou](namesti-pred.jpg) · [Náměstí po úpravě](namesti-po.jpg)

## Čas výběru

V Node.js jsme obě verze porovnali nad stejnými 149 dlaždicemi a stejnými 384 polohami z prohlížeče. Před měřením jsme pro každý limit ověřili úplné pořadí výsledku a zahřáli obě verze. Každý sloupec v následující tabulce uvádí průměr z 2 304 přepočtů v mikrosekundách. Běhy následovaly zleva doprava.

| Předvolba a počet lamp | Před 1 | Po 1 | Po 2 | Před 2 |
| --- | ---: | ---: | ---: | ---: |
| Střední, 48 | 61,04 | 12,77 | 12,21 | 61,12 |
| Vysoká, 128 | 61,37 | 21,38 | 21,19 | 61,47 |
| Ultra, 256 | 61,40 | 29,46 | 28,85 | 61,80 |

Na těchto datech zabrala jedna aktualizace v Ultra o 52–53 % méně času.

## Noční jízda

`tools/measure_map.mjs` měřil desetisekundovou jízdu s kamerou za autem, v Ultra, za jasna ve 22 hodin, v rozlišení 1 920 × 1 080 a s vypnutou automatickou změnou kvality. Volby byly `--camera=car-behind --paced --allocations`. Každá jízda měřila 103 metrů a obsahovala jeden snímek delší než 50 ms.

| Běh | Snímky/s | Příprava P95 (ms) | GPU P95 (ms) | Nejdelší úklid paměti (ms) |
| --- | ---: | ---: | ---: | ---: |
| Před 1 | 59,2 | 4,9 | 13,24 | 1,77 |
| Po 1 | 59,3 | 5,1 | 13,30 | 1,46 |
| Po 2 | 59,2 | 5,0 | 12,58 | 1,44 |
| Před 2 | 59,2 | 4,8 | 12,45 | 1,69 |

Celková plynulost jízdy vyšla prakticky stejně. Příprava snímku se po změně v obou dvojicích prodloužila o 0,2 ms, nejdelší úklid paměti se zkrátil přibližně o čtvrt milisekundy. Čas GPU byl ve všech čtyřech jízdách nad cílovými 12 ms. Logika, fyzika i příprava obrazu se vešly do rozpočtu.

## Místní kontroly

Prošlo 794 testů JavaScriptu a 17 vybraných scénářů v Chromiu s WebGPU. Nové testy pokrývají hranice výběru (440 metrů pro lampu a 600 metrů pro střed dlaždice), převýšení, posun svítidla vůči patě lampy, shody vzdáleností, odlomenou lampu i odebrání dlaždice. Při různých počtech dostupných světel porovnávají výsledek se stabilním seřazením všech způsobilých lamp. V prohlížeči prošly i zhasnutí lampy v centru a její ulomení a následná oprava. Prošly kontrola zápisu, formát a produkční sestavení. Sestavení dál hlásí překročení 900 kB u velkého balíku JavaScriptu.
