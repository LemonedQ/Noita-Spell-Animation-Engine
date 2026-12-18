import { describe, expect, it } from 'vitest';
import {
  TranslationStore,
  parseProjectConfig,
  parseWetCliArgs,
  parseWikiWand2,
  serializeConfigToJson,
} from '../src/index.js';

describe('NoitaMAE Input Parsers', () => {
  it('parses JSON and YAML configs with defaults and round-trips JSON', () => {
    const yamlSrc = `
wand:
  actionsPerRound: 2
  castDelay: 12
  reloadTime: 24
  manaMax: 450
  spells:
    - id: BURST_2
    - LIGHT_BULLET_TRIGGER
    - id: POLLEN
      usesRemaining: 10
env:
  unlimitedSpells: true
render:
  background: "#121826"
  modules:
    - deckFlow
    - evalTree
`;
    const cfg = parseProjectConfig(yamlSrc, 'yaml');
    expect(cfg.wand.actionsPerRound).toBe(2);
    expect(cfg.wand.spells).toHaveLength(3);
    expect(cfg.wand.spells[1].id).toBe('LIGHT_BULLET_TRIGGER');
    expect(cfg.wand.spells[2].usesRemaining).toBe(10);
    expect(cfg.env.unlimitedSpells).toBe('normal');
    expect(cfg.render.modules).toEqual(['deckFlow', 'evalTree']);

    const noneCfg = parseProjectConfig(yamlSrc.replace('unlimitedSpells: true', 'unlimitedSpells: none'), 'yaml');
    expect(noneCfg.env.unlimitedSpells).toBe('none');
    const allCfg = parseProjectConfig(yamlSrc.replace('unlimitedSpells: true', 'unlimitedSpells: all'), 'yaml');
    expect(allCfg.env.unlimitedSpells).toBe('all');

    const roundTrip = parseProjectConfig(serializeConfigToJson(cfg), 'json');
    expect(roundTrip.wand.manaMax).toBe(450);
    expect(roundTrip.render.background).toBe('#121826');
  });

  it('parses wand_eval_tree-style CLI arguments', () => {
    const parsed = parseWetCliArgs([
      '-sc', '2',
      '-u',
      '-d',
      '-e',
      '-sh',
      '-m', '600',
      '-cd', '8',
      '-rt', '30',
      '-ac', 'DAMAGE,MANA_REDUCE',
      '--seed', '77',
      '--next-cast-delay', '30',
      '--mode', 'streaming',
      '--max-steps', '500',
      'BURST_3',
      'LIGHT_BULLET:12',
    ]);

    expect(parsed.wand.actionsPerRound).toBe(2);
    expect(parsed.wand.shuffleDeckWhenEmpty).toBe(true);
    expect(parsed.wand.manaMax).toBe(600);
    expect(parsed.wand.alwaysCasts?.map((a) => a.id)).toEqual(['DAMAGE', 'MANA_REDUCE']);
    expect(parsed.wand.spells).toEqual([
      { id: 'BURST_3' },
      { id: 'LIGHT_BULLET', usesRemaining: 12 },
    ]);
    expect(parsed.env.unlimitedSpells).toBe('normal');
    expect(parseWetCliArgs(['-u', 'none', 'LIGHT_BULLET']).env.unlimitedSpells).toBe('none');
    expect(parseWetCliArgs(['-u', 'normal', 'LIGHT_BULLET']).env.unlimitedSpells).toBe('normal');
    expect(parseWetCliArgs(['-u', 'all', 'LIGHT_BULLET']).env.unlimitedSpells).toBe('all');
    expect(parseWetCliArgs(['LIGHT_BULLET']).env.unlimitedSpells).toBe('normal');
    expect(parsed.env.maximizeUses).toBe(false);
    expect(parsed.env.everyOtherState).toBe(true);
    expect(parsed.env.nextCastDelay).toBe(30);
    expect(parsed.env.randomSeed).toBe(77);
    expect(parsed.sim.mode).toBe('streaming');
    expect(parsed.sim.maxSteps).toBe(500);
  });

  it('parses Noita Wiki {{Wand2|...}} templates with English spell names', () => {
    const store = new TranslationStore();
    const wikiTemplate = `{{Wand2
      | shuffle = No
      | spellsCast = 1
      | castDelay = 0.17
      | rechargeTime = 0.50
      | manaMax = 420
      | manaCharge = 210
      | capacity = 6
      | spread = -2.5
      | speed = 1.25
      | alwaysCasts = Add Mana
      | spells = Spark Bolt with Trigger, Damage Plus, Double Spell, Chainsaw, Triplicate Bolt
    }}`;

    const wand = parseWikiWand2(wikiTemplate, store);
    expect(wand.shuffleDeckWhenEmpty).toBe(false);
    expect(wand.actionsPerRound).toBe(1);
    expect(wand.castDelay).toBe(10); // round(0.17 * 60)
    expect(wand.reloadTime).toBe(30); // round(0.50 * 60)
    expect(wand.manaMax).toBe(420);
    expect(wand.manaChargeSpeed).toBe(210);
    expect(wand.capacity).toBe(6);
    expect(wand.spreadDegrees).toBe(-2.5);
    expect(wand.speedMultiplier).toBe(1.25);
    expect(wand.alwaysCasts?.map((s) => s.id)).toEqual(['MANA_REDUCE']);
    expect(wand.spells.map((s) => s.id)).toEqual([
      'LIGHT_BULLET_TRIGGER',
      'DAMAGE',
      'BURST_2',
      'CHAINSAW',
      'BUCKSHOT',
    ]);
  });

  it('parses {{Wand|spell1=...}} templates with numbered spell slots and high default mana', () => {
    const store = new TranslationStore();
    const wandTemplate = `{{Wand
| capacity = 15
| spell1   = BURST_3
| spell2   = ADD_DEATH_TRIGGER
| spell3   = LARPA_CHAOS_2
| spell4   = LINE_ARC
| spell5   = MEGALASER
| spell6   = BURST_2
| spell7   = DAMAGE
| spell8   = SWAPPER_PROJECTILE
| spell9   = EXPLODING_DEER
| spell10  = DIVIDE_10
| spell11  = DIVIDE_4
| spell12  = DIVIDE_2
| spell13  = DIVIDE_3
| spell14  = PHASING_ARC
| spell15  = RESET
}}`;

    const wand = parseWikiWand2(wandTemplate, store);
    expect(wand.capacity).toBe(15);
    expect(wand.manaMax).toBe(10000);
    expect(wand.spells.map((s) => s.id)).toEqual([
      'BURST_3',
      'ADD_DEATH_TRIGGER',
      'LARPA_CHAOS_2',
      'LINE_ARC',
      'MEGALASER',
      'BURST_2',
      'DAMAGE',
      'SWAPPER_PROJECTILE',
      'EXPLODING_DEER',
      'DIVIDE_10',
      'DIVIDE_4',
      'DIVIDE_2',
      'DIVIDE_3',
      'PHASING_ARC',
      'RESET',
    ]);
  });

  it('parses {{Wand_Card}} templates and resolves Giga Nuke', () => {
    const store = new TranslationStore();
    const wandCard = `{{Wand_Card
| capacity    = 3
| spellsCast  = 1
| castDelay   = 0.17
| rechargeTime = 0.33
| manaMax     = 100
| alwaysCasts = Add Mana
| spell1      = BURST_2
| spell2      = Giga Nuke
| spell3      = Wand Refresh
}}`;

    const wand = parseWikiWand2(wandCard, store);
    expect(wand.capacity).toBe(3);
    expect(wand.actionsPerRound).toBe(1);
    expect(wand.castDelay).toBe(10);
    expect(wand.reloadTime).toBe(20);
    expect(wand.manaMax).toBe(100);
    expect(wand.alwaysCasts?.map((s) => s.id)).toEqual(['MANA_REDUCE']);
    expect(wand.spells.map((s) => s.id)).toEqual(['BURST_2', 'NUKE_GIGA', 'RESET']);
  });

  it('parses {{Wand}} template resolving Add expiration trigger, Triplicate bolt, Spark bolt, Burst of air, and Acid ball', () => {
    const store = new TranslationStore();
    const wandTemplate = `{{Wand
| wandPic =
| capacity = 5
| shuffle = No
| spellsCast = 1
| alwaysCasts = 
| spell1 = Add expiration trigger
| spell2 = Triplicate bolt
| spell3 = Spark bolt
| spell4 = Burst of air
| spell5 = Acid ball
}}`;

    const wand = parseWikiWand2(wandTemplate, store);
    expect(wand.capacity).toBe(5);
    expect(wand.shuffleDeckWhenEmpty).toBe(false);
    expect(wand.actionsPerRound).toBe(1);
    expect(wand.alwaysCasts).toEqual([]);
    expect(wand.spells.map((s) => s.id)).toEqual([
      'ADD_DEATH_TRIGGER',
      'BUCKSHOT',
      'LIGHT_BULLET',
      'AIR_BULLET',
      'ACIDSHOT',
    ]);
  });

  it('parses {{Wand3}} template with numbered spells, Spell duplication, and mod spell DRAW_EAT', () => {
    const store = new TranslationStore();
    const wand3Template = `{{Wand3
| capacity = 10
| shuffle = No
| spellsCast = 1
| alwaysCasts = 
| spell1 = Add trigger
| spell2 = Chainsaw
| spell3 = DRAW_EAT
| spell4 = Divide by 10
| spell5 = Divide by 10
| spell6 = Spell duplication
| spell7 = Spark bolt
| spell8 = Divide by 10
| spell9 = Divide by 10
| spell10 = Damage Plus
}}`;

    const wand = parseWikiWand2(wand3Template, store);
    expect(wand.capacity).toBe(10);
    expect(wand.shuffleDeckWhenEmpty).toBe(false);
    expect(wand.actionsPerRound).toBe(1);
    expect(wand.alwaysCasts).toEqual([]);
    expect(wand.spells.map((s) => s.id)).toEqual([
      'ADD_TRIGGER',
      'CHAINSAW',
      'DRAW_EAT',
      'DIVIDE_10',
      'DIVIDE_10',
      'DUPLICATE',
      'LIGHT_BULLET',
      'DIVIDE_10',
      'DIVIDE_10',
      'DAMAGE',
    ]);
  });

  it('parses spotlightNodes with string shorthand and explicit once/all mode', () => {
    const cfg = parseProjectConfig(
      {
        wand: {
          spells: ['DIVIDE_3', 'LIGHT_BULLET'],
        },
        spotlightNodes: [
          'r2',
          { target: '@1/DIVIDE_3/ACT:LIGHT_BULLET', mode: 'all' },
        ],
      },
      'json',
    );
    expect(cfg.spotlightNodes).toEqual([
      { target: 'r2', mode: 'once' },
      { target: '@1/DIVIDE_3/ACT:LIGHT_BULLET', mode: 'all' },
    ]);
  });
});
