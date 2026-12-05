# E128 · Fyzika a pocit z jízdy

Výchozí revize `6edec08` obsahuje uzavřenou E127. Prošly běžné kontroly
`rychle` a `prohlizec`. [Protokol E127](../E127.md)

## Hotovo · 1. Proražení lamp, značek a zábradlí

- Slabý náraz lampu nechá stát a značka se podle síly může ohnout. Jakmile náraz překročí
  práh zlomení, vůz projede dál. Zlomení odebere 8 % odhadovaného impulsu a případný střet
  s volnými úlomky má vlastní fyzikální účinek. Odhad impulsu zahrnuje i otáčení v místě kontaktu.
- Průraz zábradlí otevře mezeru i při zaplněném limitu trosek. Při plném limitu se vynechají
  nové volné úlomky. Stejné pravidlo platí pro lampy a značky.
- Škoda Fabia II na stejné rovné zkušební ploše a při rozjezdu na 60 km/h narazila rychlostí
  58,25 km/h. Před úpravou se po kontaktu odrazila zpět rychlostí 0,21 km/h. Po úpravě vůz
  pokračoval rychlostí 53,48 km/h u lampy i samostatné značky. Oba objekty se ulomily.
- Minutový záznam simulace vykazuje prvních pět stejných vzorků. První rozdíl v průběhu jízdy
  nastane v 21,15 s při zásahu lampy `lamp/5668/osm-12379`. Nový průběh se shoduje ve všech
  třinácti vzorcích při hardwarovém i softwarovém WebGPU v Chromiu. Referenční záznam je proto
  aktualizovaný už po prvním kroku. Po dokončení fyziky se ověří znovu v kroku 6.

## Místní ověření · 5. 12. 2026

- Kontrola kódu, formátu a rozměrů kódu, 737 testů v Node a produkční sestavení prošly.
- V Chromiu prošlo 37 cílených scénářů fyziky a provozu i tři scénáře sledování ranní dopravy.
  Nejdelší stání bylo 118,5 s na Klatovské a 62,5 s u hlavního nádraží. Prošla i obě měření
  průjezdu Fabie skrz lampu a značku.
- Prošlo všech 15 základních prohlížečových scénářů `@zaklad` včetně porovnání minutového
  záznamu, uložení hry a rozpočtu vykreslování na nízkou kvalitu.

## Hotovo · 2. Jízdní model, pérování a přechod do fyziky

- Kola se zvedají a klesají podle skutečného zdvihu pérování. Sporťák má spodní hranu kolizní
  karoserie o 6 cm výš, aby méně zadrhával o obrubník. Arkádová stabilizace se se stáčením
  volantu plynule ubírá. Při zastavení ve svahu se automaticky přibrzdí a po přidání plynu brzda povolí.
- Při přechodu aut do fyziky ve 150 m a zpět za 220 m zůstává sklon karoserie. Kola i motor
  navazují na rychlost vozu. Výška zaparkovaných vozů se při převzetí kontroluje u náprav.
  Pomocná kolizní tělesa aut sledují i náklon. U stojících aut, chodců a vozů MHD se stejná
  poloha do fyziky neposílá opakovaně.
- Rozdíly v přilnavosti se promítají i do rychlosti, kterou hra volí pro okolní auta před
  ostrou zatáčkou. Na prudkém klesání okolní vozy přibrzdí i mimo stopčáru.

### Měření na suchu v realistickém režimu

| Auto | Zrychlení 0–100 km/h | Brzdná dráha ze 100 km/h | Boční zrychlení na 50m oblouku |
| --- | ---: | ---: | ---: |
| Fabia | 11,33 s | 43,49 m | 0,875 g |
| Sedan | 9,38 s | 43,40 m | 0,881 g |
| Sporťák | 5,38 s | 36,30 m | 0,891 g |
| Dodávka | 20,00 s | 42,47 m | 0,876 g |

Fabia ve výchozí revizi brzdila 48,36 m. Při rychlejší zkoušce na stejném oblouku
s cílem 87,5 km/h se sporťák od stopy odchýlil nejvýš o 0,14 m a dodávka o 3,65 m.
Prošla zkouška zastavení a rozjezdu v 15% svahu i náraz do stěny ve 250 km/h.

### Místní ověření · 5. 12. 2026

- Prošlo 753 testů v Node, kontrola kódu a formátu i produkční sestavení.
- Prošlo 43 cílených prohlížečových scénářů a všech 15 základních scénářů `@zaklad`.
- Prošly tři scénáře sledování ranní dopravy. Nejdelší čekání bylo 70 s na Klatovské a
  60,5 s u hlavního nádraží. V obou místech zůstala auta v jízdních pruzích a nejvýš 40
  vozů mělo současně plnou fyziku.
- Minutový záznam je aktualizovaný po doložené změně jízdního modelu. Počáteční snímek
  zůstal shodný. První rozdíl v okolním provozu je ve vzorku v 5 s a první rozdíl v poloze
  hráčova auta ve vzorku v 15 s. Všech 13 vzorků se shodlo při hardwarovém i softwarovém
  WebGPU. Scénář stále ověřuje nástup, více než 20 m jízdy a výstup. V kroku 6 se zapíše
  stav po dokončení celé etapy.

## Přeskočeno · 3. Sjednocení 60Hz kroku a interpolace pro 120/144 Hz

Podle rozhodnutí autora z 5. 12. 2026 se tento krok v etapě E128 vynechává.

## Hotovo · 4. Elektrokolo a neasistovaný vrtulník

- Kolo i jezdec se podélně naklánějí podle svahu. Při brzdění z 21,6 km/h na svahu se
  sklonem 18 % byla brzdná dráha 2,66 m do kopce, 3,22 m na rovině a 4,07 m z kopce.
  Při šikmém kontaktu předního kola zůstává složka rychlosti podél překážky. Ověřená tělesa
  zahrnují auta, zábradlí a stěny. Nízký obrubník kolo přejede.
- Sražený jezdec padá v místě nárazu bez mezikroku chůze. Při vypnuté fyzice pádů se
  použije běžné sesednutí na bezpečném místě.
- Vrtulník bez asistence tlumí náklony kolem vlastních os. Při puštění ovládání se výchozí
  boční náklon zhruba 20° za dvě sekundy zmenšil na 0,09°. Před úpravou se po stejné době
  nezměnil. Po šesti sekundách trvalého povelu vpřed se podélný náklon ustálil kolem 39°,
  nejvyšší krátkodobá hodnota byla 43,16°. Ověřeno i při současném zatáčení.

### Místní ověření · 5. 12. 2026

- Prošlo 759 testů v Node, kontrola kódu a formátu i produkční sestavení.
- Prošlo 33 cílených prohlížečových scénářů včetně dvou nových zkoušek jízdy a pádu z kola.
  Prošlo také všech 15 základních scénářů `@zaklad`. Minutový záznam chůze a jízdy odpovídá
  referenci z kroku 2.

## Odloženo · 5. Chůze, plavání, pády a provoz

Autor chce tyto úpravy doladit později a plánuje předělat model herní postavy. Při návratu ke
kroku 5 zohlednit nový model u chůze, plavání a pádů. Součástí odloženého kroku zůstávají
reakce chodců v provozu a vyprošťování zaseknutých vozidel.

## Zbývá k uzavření

Závěrečné ověření a protokol podle kroku 6 v [zadání E128](E128.md).
