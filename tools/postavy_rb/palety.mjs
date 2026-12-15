// Vypíše podoby a palety pošťáků (podobaPostaka a modelLook s rolí posta) jako JSON pro náhledy (E145).
import { POSTA_VARIANTS, podobaPostaka } from '../../src/entities/character-mh.js';
import { CHARACTER_SLOTS } from '../../src/entities/character-model.js';
import { modelLook } from '../../src/entities/models.js';

const vystup = { slots: CHARACTER_SLOTS, posta: [] };
for (let v = 0; v < POSTA_VARIANTS; v++) {
  vystup.posta.push({ podoba: podobaPostaka(v), look: modelLook(v, false, 'posta') });
}
console.log(JSON.stringify(vystup));
