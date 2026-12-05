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

## Zbývá

Kroky 2–6 podle [zadání E128](E128.md). Následuje jízdní model aut, pérování kol a plynulý přechod
okolních vozů do fyziky.
