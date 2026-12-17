import { SpellType } from '../../types/trace.js';
import type { CustomSpellDef, ModSpellPack } from '../../types/wand.js';

/**
 * DRAW_EAT ("Eat 1 draw") from nobys_things (`mod_data/scripts/gun/new_actions.lua`).
 */
export const DRAW_EAT_SPELL: CustomSpellDef = {
  id: 'DRAW_EAT',
  modId: 'nobys_things',
  name: 'Eat 1 draw',
  nameZh: '吃掉1次抽取',
  aliases: ['Eat 1 draw', 'Draw Eat', '吃掉1次抽取'],
  description: 'Takes 1 place in a multicast but self-discards',
  type: SpellType.OTHER,
  mana: 0,
  maxUses: -1,
  sprite: 'mods/nobys_things/mod_data/images/ui_gfx/eat_draw.png',
  sourceUrl: 'https://github.com/noby-y/nobys_things/blob/main/mod_data/scripts/gun/new_actions.lua',
  luaActionCode: `
    local data = hand[#hand]
    if ( #hand > 0 ) and ( data ~= nil ) and ( data.id == "DRAW_EAT" ) then
      table.insert( discarded, data )
      table.remove( hand, #hand )
    end
  `,
};

export const NOBYS_THINGS_PACK: ModSpellPack = {
  modId: 'nobys_things',
  name: "Noby's Things",
  sourceUrl: 'https://github.com/noby-y/nobys_things',
  spells: [DRAW_EAT_SPELL],
};
