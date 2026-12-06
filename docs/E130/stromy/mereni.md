# E130 · Sezónní vykreslení stromů

Srovnání s revizí `32e99b9` na MacBooku s čipem Apple M4, Chromium 159, WebGPU přes Metal, 6. 12. 2026. Obě produkční sestavení mají stejné modely stromů a stejný atlas pro pohled z dálky.

## Co se počítá

Blízké modely listnáčů, keřů a ovocných stromů používají test průhlednosti od prosince do února. Tehdy zmizí listí a zůstanou kmen a větve. Od března do listopadu se koruna vykreslí jako neprůhledná. Jehličnany zůstávají zelené celý rok. Vzdálené pohledy na všechny druhy stromů nadále používají průhledné okolí obrázku.

Dříve se pro každý kreslený bod blízkého modelu vyhodnocovaly dvě vrstvy šumu pro listoví a jedna pro kůru. Nyní se šum listoví počítá jen tam, kde přispívá k barvě a normále listí, nejdále do 115 m od kamery. Kresba kůry má dosah 52 m. Přechody s rostoucí vzdáleností si zachovávají původní plynulé zeslabení. Vypnutí efektů listoví přeskočí všechny tři výpočty. Ve vygenerovaném programu WebGPU jsme ověřili, že volání šumu jsou uvnitř obou odpovídajících podmínek.

Při stavbě vzdálených stromů dlaždice převezme vrcholy, normály, souřadnice textury a indexy čtyřúhelníku. Dočasnou geometrii ihned uvolní. Tím odpadla dodatečná kopie těchto polí při každém načtení dlaždice.

## Snímky a počty vykreslených objektů

Jasno, 10 hodin, Ultra, 1 280 × 720, semínko 1729. Kamery odpovídají souboru [pohledů na stromy](../../../tools/tree-views.json). Ve všech čtyřech pohledech vyšly počty volání a trojúhelníků celé scény před úpravou i po ní shodně.

| Místo a datum | Volání | Trojúhelníky | Před | Po |
| --- | ---: | ---: | --- | --- |
| Lochotínský park, 17. června 2026 | 407 | 612 568 | [Letní park](lochotin-park-leto-pred.jpg) | [Letní park](lochotin-park-leto-po.jpg) |
| Lochotínský park, 15. ledna 2027 | 393 | 604 361 | [Zimní park](lochotin-park-zima-pred.jpg) | [Zimní park](lochotin-park-zima-po.jpg) |
| Lochotín z vrtulníku, 17. června 2026 | 366 | 614 047 | [Letní sídliště](lochotin-vrtulnik-leto-pred.jpg) | [Letní sídliště](lochotin-vrtulnik-leto-po.jpg) |
| Lochotín z vrtulníku, 15. ledna 2027 | 351 | 608 873 | [Zimní sídliště](lochotin-vrtulnik-zima-pred.jpg) | [Zimní sídliště](lochotin-vrtulnik-zima-po.jpg) |

V parku lze na stejném listnáči vpravo u pěšiny porovnat letní korunu a zimní větvení. Jehličnany podél pěšiny si zachovávají siluetu. Průměrná absolutní odchylka dvojic obrázků JPEG přes všechny pixely a barevné kanály vyšla podle pohledu 0,36 až 1,18 stupně z 255. Zahrnuje i okolní krajinu.

## Čas GPU v pevném pohledu

Měřeno nástrojem `tools/measure_views_gpu.mjs` ve dvou kolech s obráceným pořadím verzí. V každém pohledu jsme po deseti zahřívacích snímcích změřili padesát dalších. Tabulka uvádí průměr dvou mediánů celkového času GPU při vykreslení celé scény.

| Pohled | Před | Po | Rozdíl |
| --- | ---: | ---: | ---: |
| Letní park | 7,73 ms | 7,57 ms | −2,1 % |
| Letní pohled z vrtulníku | 8,45 ms | 7,93 ms | −6,2 % |
| Zimní park | 7,37 ms | 7,50 ms | +1,8 % |
| Zimní pohled z vrtulníku | 9,11 ms | 10,13 ms | +11,2 % |

V letním parku jsme cenu blízkých modelů oddělili od zbytku obrazu. Obě verze byly současně připravené v témže prohlížeči. Ve čtyřech střídavých kolech jsme měřili dávky po čtyřech snímcích, vždy po pěti zahřívacích dávkách následovalo dvacet měřených. U samotných plných modelů stromů, bez stínů a následných obrazových efektů, klesl průměr mediánů z 0,389 na 0,328 ms GPU za snímek (−15,8 %). Celá scéna v témže dávkovém měření vyšla 4,514 → 4,465 ms (−1,1 %).

U zimního pohledu z vrtulníku vyšel při prvním porovnání nárůst o 11,2 %. Jednotlivá kola ale vyšla opačně (8,26 → 11,99 a 9,96 → 8,26 ms). Proto jsme zopakovali tentýž pohled střídavě na dvou současně načtených verzích stejnou dávkovou metodou jako v letním parku. Pro celou scénu vyšlo 4,469 → 4,473 ms (+0,1 %) a pro samotné blízké stromy 0,221 → 0,217 ms. Původní rozdíl se při opakování nepotvrdil. Příčinu kolísání mezi prvotními koly toto měření neurčilo.

## Letní jízda městem

Desetisekundová jízda s kamerou za autem, 1 920 × 1 080, Ultra, jasno, 17. června v 10 hodin. Příkaz `node tools/measure_map.mjs '<adresa hry>?quality=ultra&weather=clear&date=2026-06-17&hour=10' --camera=car-behind --paced`. Pořadí verzí bylo ve druhé dvojici obrácené.

| Dvojice | GPU před → po, P95 | Příprava obrazu před → po, P95 | Průměrná frekvence před → po |
| --- | ---: | ---: | ---: |
| 1 | 14,35 → 13,43 ms | 6,5 → 6,3 ms | 58,5 → 58,5 FPS |
| 2 | 13,24 → 13,37 ms | 6,4 → 6,2 ms | 58,5 → 58,5 FPS |

Všechny čtyři jízdy ujely 101 metrů. Příprava obrazu byla v obou dvojicích kratší o 0,2 ms. U celé jízdy zůstaly překročené rozpočty 6 ms na přípravu a 12 ms na GPU. Vyšší snímková frekvence se neprokázala.

## Místní kontroly

Prošlo všech 775 testů JavaScriptu, lint, kontrola formátu, kontrola velikosti kódu a produkční sestavení. Osm cílených scénářů v Chromiu pokrylo všechny čtyři grafické předvolby, osm referenčních pohledů, přepínač efektů listoví, přechod na vzdálené modely a zachování kolizí v zimě. Prošlo také všech patnáct základních scénářů.

Nová zkouška vykreslí stejný listnáč a jehličnan proti jednobarevnému pozadí při čtyřech změnách data. Měří počet pixelů, které zakrývá strom. Listnáč v létě zakrývá více než dvojnásobek pixelů oproti zimě. Po návratu do zimy i na jaře zkouška naměří opět příslušnou zimní a letní plochu. U jehličnanu zůstane počet zakrytých pixelů ve všech obdobích stejný. Zkouška prošla na hardwarovém i softwarovém WebGPU.
