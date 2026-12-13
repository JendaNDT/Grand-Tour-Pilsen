// Vypíše palety modelLook (src/entities/models.js) jako JSON pro náhledy postav (E144, krok 5).
import { modelLook } from '../../src/entities/models.js';
import { CHARACTER_SLOTS } from '../../src/entities/character-model.js';

const palety = { slots: CHARACTER_SLOTS, hero: modelLook(0, true), ped: [] };
for (let v = 0; v < 40; v++) palety.ped.push(modelLook(v));
console.log(JSON.stringify(palety));
