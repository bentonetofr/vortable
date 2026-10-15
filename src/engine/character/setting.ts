// ────────────────────────────────────────────────────────
// Ambientação do criador de personagem: a campanha diz se o mundo é medieval
// (fantasia, tipo D&D) ou moderno/apocalíptico, e o criador só oferece as peças
// que combinam (sem pistola numa campanha de espadas, nem elmo de placas num
// apocalipse zumbi). O filtro vale só pro que o criador oferece: personagens
// já salvos com peças de fora continuam abrindo (o criador só deixa de mostrá-las
// ao reabrir, ver `restrictData`).
// ────────────────────────────────────────────────────────

import type { CharItem, CharacterData } from './catalog'

/** 'medieval' = fantasia/Idade Média · 'modern' = atual/apocalipse · ausente = tudo. */
export type CharacterSetting = 'medieval' | 'modern'

/** Peças `tlou/` (apocalipse) que não destoam num mundo medieval. */
const MEDIEVAL_TLOU_OK = /^tlou\/(weapon_(hand|back|hip)\/(machadinha|facao|faca|arco)|body\/cachorro|head\/nenhuma|grime\/|clothes\/surrada|legs\/surrada|hat\/(gorro|boina|chapeu))/

/** Peças do LPC que destoam num mundo medieval (roupa e coisa de hoje). */
const MEDIEVAL_NO = new RegExp([
  'backpack_jetpack', 'facial_glasses(_shades|_sunglasses|_nerd|_secretary)?$', 'neck_necktie',
  'torso_clothes_tshirt', '_polo$', 'sleeveless_tanktop', 'torso_jacket_(trench|santa)', 'hat_holiday_christmas',
  'hat_formal_(bowler|tophat)', 'heads_alien',
].join('|'))

/** Peças que destoam num mundo moderno (armadura, elmo, magia, raças e partes de fantasia). */
const MODERN_NO = new RegExp([
  'headwear/helmets/helmets/', 'hat_magic_', 'hat_formal_(crown|tiara)', 'hat_bicorne', 'hat_tricorne', 'hat_cap_(cavalier|bonnie)',
  'torso_chainmail', 'torso_armour_', 'legs_armour', 'feet_armour', 'feet_hoofs', 'arms/shoulders/', 'arms/wrists/arms_bracers',
  'torso_jacket_(iverness|tabard|frock)', 'torso_clothes_(robe|tunic)', 'belt_(mage|robe)', 'legs_(skirt_belle|skirts_legion|pantaloons|hose)',
  'hat_helmet_mail',
  '^head/heads/(fantasy|beast|reptile|farm)/', 'heads_(jack|frankenstein|skeleton)', 'body_skeleton',
  'head_ears_(dragon|elven|avyon|zabos|lykon)', 'eyes_cyclops', 'backpack_jetpack',
].join('|'))

/** A peça combina com a ambientação? */
export function fitsSetting(item: CharItem, setting: CharacterSetting | undefined): boolean {
  if (!setting) return true
  const id = item.id
  if (setting === 'medieval') {
    if (id.startsWith('tlou/')) return MEDIEVAL_TLOU_OK.test(id)
    return !MEDIEVAL_NO.test(id)
  }
  if (['wings', 'horns', 'tail'].includes(item.slot)) return false
  return !MODERN_NO.test(id)
}

/**
 * Uma cópia do catálogo só com as peças da ambientação. É um catálogo novo (o
 * original fica intacto, ele é compartilhado): `normalizeAppearance` com ele tira
 * do personagem aberto o que não combina.
 */
export function restrictData(data: CharacterData, setting: CharacterSetting | undefined): CharacterData {
  if (!setting) return data
  const items = data.catalog.items.filter((i) => fitsSetting(i, setting))
  return { ...data, catalog: { ...data.catalog, items }, byId: new Map(items.map((i) => [i.id, i])) }
}
