# E130 · Detail terénu zblízka

Srovnávací revize `32f1e1c`. Na vysoké kvalitě a v Ultra se v blízkosti hranice přírodních povrchů dříve četly dvě fotografie barev i dvě mapy normál pro každý z obou povrchů. Nyní se druhé natočení čte pouze pro převládající povrch. Když podíl přimíchané vrstvy vzroste z 35 % na 50 %, vliv natočeného vzorku plynule klesá k nule. Při výměně pořadí vrstev tak obě používají stejné promítnutí. Rozložení povrchů nadále vychází ze čtyř bodů masky, se stejnou šířkou přechodu a stejným dosahem detailu jako dřív.

Barevný atlas přírodního terénu i jeho mapa normál mají horní mez anizotropního filtrování 8×. Při nižší předvolbě nebo limitu zařízení se použije nižší hodnota. Samostatnou texturu země s ortofotem, dlažbu a fasády dál řídí jejich původní nastavení. Na svazích strmějších než 35° se povrch nadále promítá také z obou stran.

## Měření na MacBooku

Apple M4, Chromium 159, hardwarové WebGPU přes Metal, produkční sestavení. Pevné pohledy v Ultra, okno 1 280 × 720, jasno, 17. června v 10:00, semínko 1729, adaptivní rozlišení vypnuté. Nástroj `tools/measure_views_gpu.mjs`, tři kola se střídáním pořadí verzí, na pohled deset zahřívacích a padesát měřených snímků. Časy odpovídají průměru tří mediánů práce GPU pro celou scénu.

| Pohled | GPU před | GPU po | Snímky před a po |
| --- | ---: | ---: | --- |
| Les a louka u Klabavy | 5,99 ms | 5,99 ms | [Před](klabava-les-pred.jpg) · [Po](klabava-les-po.jpg) |
| Polní cesta u Rokycan | 4,65 ms | 4,61 ms | [Před](rokycany-cesta-pred.jpg) · [Po](rokycany-cesta-po.jpg) |
| Detail přechodu hrabanky a trávy | 3,21 ms | 3,17 ms | [Před](rozhrani-pred.jpg) · [Po](rozhrani-po.jpg) |
| Lesní svah u Klabavy | 3,04 ms | 3,06 ms | [Před](svah-pred.jpg) · [Po](svah-po.jpg) |

První dva pohledy jsou v `tools/ground-views.json`. Kamera detailu rozhraní byla v bodě (12218; 68,225; −1104) a mířila na (12220; 64,85; −1106). Na svahu byla v bodě (12289,38; 37,97; −722,25) a mířila na (12288; 39,35; −726). Z měřených výšek v osmi metrech kolem tohoto bodu vychází sklon přibližně 43°.

Na hraně lesa zůstává pozvolný přechod mezi hrabankou a trávou, na prudkém svahu je vidět kresba terénu i v bočním pohledu. V jedné i druhé verzi měla každá z těchto čtyř scén při pořízení snímku shodný počet vykreslovacích volání a trojúhelníků. Rozdíl v čase GPU byl podle pohledu od −1,4 % do +0,7 %, v rozsahu kolísání jednotlivých kol.

Ve výsledném programu WebGPU pro plný materiál s prolnutím vrstev jsme porovnali skutečná místa čtení z atlasů. Na rovině při prolnutí dvou nenulových druhů vychází dohromady šest čtení barev a normál místo osmi. Když stejný přechod leží na prudkém svahu, přidá se boční promítání a jde o čtrnáct místo šestnácti. Tyto počty zahrnují jen detail přírodního terénu, jehož výpočet se měnil.

Na obou detailních snímcích jsme v levé dolní části na zemi porovnali i kontrast jemné kresby. Ve výřezu od (80, 430) do (440, 670) jsme od jasu odečetli obraz rozostřený Gaussovým filtrem o poloměru 2 px. Směrodatná odchylka rozdílu byla na rozhraní 14,91 → 14,90 stupně z 255 a na svahu 7,79 → 7,79. Jde o výřezy výsledných snímků JPEG.

| Další vizuální kontroly | Před | Po |
| --- | --- | --- |
| Pole u Rokycan, maska orné půdy (kód 4) | [Pole před](pole-pred.jpg) | [Pole po](pole-po.jpg) |
| Hrana pěšiny ve Smetanových sadech | [Pěšina před](sady-pesina-pred.jpg) | [Pěšina po](sady-pesina-po.jpg) |

Místně prošlo všech 767 testů JavaScriptu, lint, formát, kontrola velikosti kódu a produkční sestavení. Nový test ověřuje omezení obou kanálů při založení atlasu, snížení předvolby i návratu na vysokou a kontroluje, že mezní hodnota nevyvolá zbytečné nahrání. V Chromiu prošlo 22 cílených scénářů (včetně čtyř předvoleb, hran pěšin, dlažby za mokra a sněhu a osmi referenčních pohledů) a všech 15 základních. Terén v Ultra prošel také na softwarovém WebGPU.

## Kontrolní jízda ve městě

Desetisekundová jízda v Ultra (1 920 × 1 080, kamera za autem, jasno, 17. 11. v 11:30, semínko 1729). Příkaz `node tools/measure_map.mjs '<adresa hry>?quality=ultra&weather=clear&date=2026-11-17&hour=11.5' --camera=car-behind --paced`. Po třech párech jízd následovaly kvůli kolísání dvě další dvojice. Pořadí verzí se mezi dvojicemi obracelo.

| Dvojice | GPU před → po, P95 | Příprava obrazu před → po, P95 | Průměrná frekvence před → po |
| --- | ---: | ---: | ---: |
| 1 | 15,47 → 14,88 ms | 7,4 → 7,3 ms | 58,5 → 53,6 FPS |
| 2 | 15,07 → 13,96 ms | 7,3 → 7,3 ms | 58,5 → 58,5 FPS |
| 3 | 14,61 → 20,45 ms | 7,3 → 10,0 ms | 58,4 → 54,2 FPS |
| 4 | 21,17 → 21,43 ms | 8,6 → 9,6 ms | 55,8 → 54,7 FPS |
| 5 | 22,74 → 22,87 ms | 9,3 → 10,4 ms | 53,7 → 51,7 FPS |

Medián pěti průměrných frekvencí klesl z 58,4 na 54,2 FPS. První jízda po změně měla 433ms prodlevu a ujela 87 m. Ostatní jízdy ujely 101 m. Medián P95 GPU vyšel 15,47 → 20,45 ms a medián přípravy obrazu 7,4 → 9,6 ms. Pomalejší série se projevila u nové verze již ve třetí jízdě a u obou verzí ve čtvrté i páté jízdě. To výrazně ovlivňuje mediány. V posledních dvou dvojicích byl rozdíl GPU mezi verzemi 0,26 a 0,13 ms. Příčinu kolísání se nepodařilo určit. Zrychlení jízdy se neprokázalo a rozpočty 12 ms GPU a 6 ms přípravy zůstávají překročené.

Pro oddělení ceny terénu od zbytku hry jsme nakonec v témže prohlížeči nechali obě verze načtené vedle sebe a střídali pevný pohled na rozhraní u Klabavy. Ve čtyřech kolech se měřilo pět zahřívacích a dvacet měřených dávek po čtyřech snímcích. Se všemi objekty a obrazovými efekty vyšel průměr mediánů 4,547 → 4,518 ms GPU na snímek. Při vykreslení pouze terénu bez stínů a následných obrazových efektů to bylo 0,901 → 0,897 ms. Většina dávek obou verzí vyšla stejně. Samotné omezení počtu čtení tedy na tomto zařízení přineslo nanejvýš malý měřitelný rozdíl.
