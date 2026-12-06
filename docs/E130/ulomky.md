# E130 · Úklid úlomků po nehodě

Porovnání s revizí `731c70d` na MacBooku s M4, 6. 12. 2026. Když je třeba uvolnit místo pro další úlomky, hra vypočítá zorné pole z aktuální polohy a natočení kamery jednou pro celý průchod. U každého úlomku nadále ověří jeho vlastní polohu, velikost a pohyb. Jakmile zbývá dost místa nebo je vyčerpán limit odstraňování, může výpočet přeskočit.

## Porovnání v běžící hře

V obou produkčních sestaveních jsme v Chromiu s hardwarovým WebGPU připravili kruh zkušebních fyzikálních těles o poloměru 35 metrů. Každé třetí těleso bylo aktivní. Použili jsme správce úlomků vysoké předvolby. Před každým úklidem jsme požádali o místo pro dalších dvacet těles nad volnou kapacitu a mezi průchody otočili kameru o 60°. Počítali jsme přístupy k pohledové matici během úklidu a zaznamenávali pořadí všech odebraných těles.

| Úlomky na začátku | Průchody po 20 | Výpočty zorného pole před úpravou | Výpočty po úpravě |
| ---: | ---: | ---: | ---: |
| 40 | 2 | 60 | 2 |
| 100 | 5 | 300 | 5 |
| 200 | 10 | 1 100 | 10 |

Pořadí všech 340 odebraných úlomků bylo stejné. V průchodech s dostatkem místa obě verze zaznamenaly nula výpočtů. Přednost měly spící úlomky mimo záběr, při shodě rozhodovalo stáří. Samostatný regresní test ověřil i otočení kamery o 180° a vyčerpaný limit odstraňování. Na původní revizi zachytil čtyři přípravy zorného pole u čtyř těles, po úpravě jednu.

## Místní kontroly

Prošlo všech 787 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. V Chromiu prošlo osm scénářů poškození a oprav a všech patnáct základních scénářů. Patří mezi ně náraz do lampy, proražení zábradlí, návrat k poškozenému vybavení po odjezdu a ovládání na telefonu.

## Kontrolní jízda městem

Nástroj `tools/measure_map.mjs` s volbami `--camera=car-behind --paced` měřil deset sekund jízdy ve vysoké předvolbě za jasna. Obě verze ujely 101 metrů při 58,5 snímku/s, se dvěma snímky delšími než 50 ms.

| Čas P95 (ms) | Před úpravou | Po úpravě | Rozpočet |
| --- | ---: | ---: | ---: |
| Fyzika | 0,7 | 0,8 | 4 |
| Logika | 1,7 | 1,8 | 2 |
| Příprava obrazu | 6,3 | 6,0 | 6 |
| GPU | 14,09 | 14,35 | 12 |

Při běžné jízdě byla v obou verzích snímková frekvence stejná a GPU překračovalo rozpočet. Jedna dvojice jízd nestačí k určení příčiny rozdílu 0,1 ms u fyziky. Úsporu při přeplnění dokládá samostatné měření počtu výpočtů nad stejnými tělesy.
