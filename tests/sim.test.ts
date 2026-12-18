import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clampMaxSteps,
  createStreamingSession,
  formatCompressedTreeText,
  getSpellCatalog,
  getWorkspaceRoot,
  registerModSpell,
  resolveAssetPaths,
  resolveSpotlightActionSteps,
  resolveVirtualPath,
  simulateWand,
  SpellType,
  TranslationStore,
  unregisterModSpell,
} from '../src/index.js';

describe('NoitaMAE Lua Simulation Core', () => {
  it('loads the full official spell catalog from Noita_beta_data', async () => {
    const catalog = await getSpellCatalog();
    expect(catalog.length).toBeGreaterThan(350);
    const spark = catalog.find((s) => s.id === 'LIGHT_BULLET');
    expect(spark).toBeDefined();
    expect(spark?.sprite).toContain('light_bullet.png');
  });

  it('simulates multicast and deck wrapping accurately', async () => {
    const trace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 300,
      spells: [{ id: 'BURST_2' }, { id: 'LIGHT_BULLET' }, { id: 'SPITTER' }],
    }, {}, { maxCasts: 2 });

    expect(trace.totalSteps).toBeGreaterThan(0);
    expect(trace.projectileGroups.length).toBeGreaterThanOrEqual(1);
    const allProjs = trace.projectileGroups.flatMap((g) => g.projectiles);
    expect(allProjs.some((p) => p.includes('light_bullet'))).toBe(true);
    expect(allProjs.some((p) => p.includes('spitter'))).toBe(true);

    // Trigger wrap with BURST_3 + 2 projectiles on cast 1
    const wrapTrace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 300,
      spells: [{ id: 'LIGHT_BULLET' }, { id: 'BURST_2' }, { id: 'SPITTER' }],
    }, {}, { maxCasts: 2 });

    const wrapMoves = wrapTrace.events.filter(
      (e) => e.type === 'card_move' && e.info.isWrap === true,
    );
    expect(wrapMoves.length).toBeGreaterThan(0);
  });

  it('respects Always Cast special draw-1 rule', async () => {
    const trace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 300,
      alwaysCasts: [{ id: 'DAMAGE' }],
      spells: [{ id: 'LIGHT_BULLET' }, { id: 'ARROW' }],
    }, {}, { maxCasts: 1 });

    // Cast #1 should fire LIGHT_BULLET only (DAMAGE in always cast does not draw an extra spell),
    // leaving ARROW in deck.
    const cast1Group = trace.projectileGroups[0];
    expect(cast1Group.projectiles.length).toBe(1);
    expect(cast1Group.projectiles[0]).toContain('light_bullet');
    expect(cast1Group.castState.damage_projectile_add).toBeGreaterThan(0);
  });

  it('produces deterministic shuffles under fixed randomSeed', async () => {
    const wand = {
      actionsPerRound: 1,
      shuffleDeckWhenEmpty: true,
      manaMax: 300,
      spells: [{ id: 'LIGHT_BULLET' }, { id: 'SPITTER' }, { id: 'ARROW' }, { id: 'RUBBER_BALL' }],
    };
    const t1 = await simulateWand(wand, { randomSeed: 4242 }, { maxCasts: 2 });
    const t2 = await simulateWand(wand, { randomSeed: 4242 }, { maxCasts: 2 });

    const seq1 = t1.projectileGroups.flatMap((g) => g.projectiles);
    const seq2 = t2.projectileGroups.flatMap((g) => g.projectiles);
    expect(seq1).toEqual(seq2);
  });

  it('tracks triggers, timers, and ADD_TRIGGER nested projectile groups', async () => {
    const trigTrace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 500,
      spells: [{ id: 'LIGHT_BULLET_TIMER' }, { id: 'DAMAGE' }, { id: 'SPITTER' }],
    }, {}, { maxCasts: 1 });

    expect(trigTrace.projectileGroups.length).toBe(1);
    const root = trigTrace.projectileGroups[0];
    expect(root.projectiles[0]).toContain('light_bullet');
    expect(root.children.length).toBe(1);
    expect(root.children[0].triggerType).toBe('timer');
    expect(root.children[0].timerFrames).toBe(10);
    expect(root.children[0].projectiles[0]).toContain('spitter');

    const addTrigTrace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 500,
      spells: [{ id: 'ADD_TRIGGER' }, { id: 'DAMAGE' }, { id: 'LIGHT_BULLET' }, { id: 'SPITTER' }],
    }, {}, { maxCasts: 1 });

    const addRoot = addTrigTrace.projectileGroups[0];
    expect(addRoot.children.length).toBe(1);
    expect(addRoot.children[0].triggerType).toBe('trigger');
    expect(addRoot.children[0].projectiles[0]).toContain('spitter');
  });

  it('compresses DIVIDE_10 into repeatCount = 10 and supports Greek letters', async () => {
    const trace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 1000,
      spells: [{ id: 'DIVIDE_10' }, { id: 'LIGHT_BULLET' }, { id: 'ALPHA' }],
    }, {}, { maxCasts: 1 });

    const cast1 = trace.compressedTrees[0];
    expect(cast1).toBeDefined();
    const divideNode = cast1.children.find((c) => c.actionId === 'DIVIDE_10');
    expect(divideNode).toBeDefined();
    expect(divideNode?.children.length).toBe(1);
    expect(divideNode?.children[0].actionId).toBe('LIGHT_BULLET');
    expect(divideNode?.children[0].repeatCount).toBe(10);

    const text = formatCompressedTreeText(trace.compressedTrees, { locale: 'zh-cn' });
    expect(text).toContain('× 10');

    // Zeta reads secondary wand options from EnvConfig
    const zetaTrace = await simulateWand(
      { actionsPerRound: 1, manaMax: 500, spells: [{ id: 'ZETA' }] },
      { zetaOptions: ['LIGHT_BULLET'] },
      { maxCasts: 1 },
    );
    expect(zetaTrace.projectileGroups.flatMap((g) => g.projectiles).some((p) => p.includes('light_bullet'))).toBe(true);
  });

  it('handles RESET (Wand Refresh) and conditional IF_HALF / IF_ENEMY', async () => {
    const resetTrace = await simulateWand({
      actionsPerRound: 1,
      manaMax: 500,
      spells: [{ id: 'LIGHT_BULLET' }, { id: 'RESET' }, { id: 'ARROW' }],
    }, {}, { maxCasts: 2 });
    const projs = resetTrace.projectileGroups.flatMap((g) => g.projectiles);
    expect(projs.some((p) => p.includes('arrow'))).toBe(false);

    // IF_ENEMY requires >= 15 enemies; skips LIGHT_BULLET to SPITTER when nEnemies = 0, casts LIGHT_BULLET when nEnemies = 15
    const noEnemyTrace = await simulateWand(
      { actionsPerRound: 1, manaMax: 500, spells: [{ id: 'IF_ENEMY' }, { id: 'LIGHT_BULLET' }, { id: 'IF_END' }, { id: 'SPITTER' }] },
      { nEnemies: 0 },
      { maxCasts: 1 },
    );
    expect(noEnemyTrace.projectileGroups.flatMap((g) => g.projectiles).some((p) => p.includes('spitter'))).toBe(true);
    expect(noEnemyTrace.projectileGroups.flatMap((g) => g.projectiles).some((p) => p.includes('light_bullet'))).toBe(false);

    const withEnemyTrace = await simulateWand(
      { actionsPerRound: 1, manaMax: 500, spells: [{ id: 'IF_ENEMY' }, { id: 'LIGHT_BULLET' }, { id: 'IF_END' }, { id: 'SPITTER' }] },
      { nEnemies: 15 },
      { maxCasts: 1 },
    );
    expect(withEnemyTrace.projectileGroups.flatMap((g) => g.projectiles).some((p) => p.includes('light_bullet'))).toBe(true);

    // IF_HALF toggles GUN_ACTION_IF_HALF_STATUS: status=0 casts LIGHT_BULLET, status=1 skips to SPITTER
    const halfOffTrace = await simulateWand(
      { actionsPerRound: 1, manaMax: 500, spells: [{ id: 'IF_HALF' }, { id: 'LIGHT_BULLET' }, { id: 'IF_END' }, { id: 'SPITTER' }] },
      { everyOtherState: false },
      { maxCasts: 1 },
    );
    expect(halfOffTrace.projectileGroups[0].projectiles.some((p) => p.includes('light_bullet'))).toBe(true);

    const halfOnTrace = await simulateWand(
      { actionsPerRound: 1, manaMax: 500, spells: [{ id: 'IF_HALF' }, { id: 'LIGHT_BULLET' }, { id: 'IF_END' }, { id: 'SPITTER' }] },
      { everyOtherState: true },
      { maxCasts: 1 },
    );
    expect(halfOnTrace.projectileGroups[0].projectiles.some((p) => p.includes('spitter'))).toBe(true);
    expect(halfOnTrace.projectileGroups[0].projectiles.some((p) => p.includes('light_bullet'))).toBe(false);
  });

  it('supports custom virtual spells and external Mod Lua append files', async () => {
    const playgroundDir = path.join(getWorkspaceRoot(), 'Gemini Playground');
    fs.mkdirSync(playgroundDir, { recursive: true });
    const modLuaPath = path.join(playgroundDir, 'test_mod_spells.lua');
    fs.writeFileSync(
      modLuaPath,
      `
table.insert(actions, {
  id = "MOD_TEST_ORB",
  name = "Mod Test Orb",
  description = "Custom mod spell for test",
  sprite = "data/ui_gfx/gun_actions/light_bullet.png",
  type = ACTION_TYPE_PROJECTILE,
  mana = 5,
  action = function()
    add_projectile("data/entities/projectiles/deck/light_bullet.xml")
  end,
})
`,
      'utf8',
    );

    try {
      const trace = await simulateWand(
        {
          actionsPerRound: 1,
          manaMax: 200,
          spells: [{ id: 'MOD_TEST_ORB' }, { id: 'CUSTOM_VIRTUAL_BOLT' }],
        },
        {},
        {
          maxCasts: 2,
          mods: {
            luaAppendFiles: [modLuaPath],
            customSpells: [
              {
                id: 'CUSTOM_VIRTUAL_BOLT',
                name: 'Custom Virtual Bolt',
                type: 0,
                mana: 12,
                luaActionCode: 'c.damage_projectile_add = c.damage_projectile_add + 0.5; add_projectile("data/entities/projectiles/deck/spitter.xml")',
              },
            ],
          },
        },
      );

      const allProjs = trace.projectileGroups.flatMap((g) => g.projectiles);
      expect(allProjs.some((p) => p.includes('light_bullet'))).toBe(true);
      expect(allProjs.some((p) => p.includes('spitter'))).toBe(true);
    } finally {
      if (fs.existsSync(modLuaPath)) {
        fs.unlinkSync(modLuaPath);
      }
    }
  });

  it('enforces Mode A maxSteps truncation and hardMaxSteps ceiling', async () => {
    expect(clampMaxSteps(50000, 10000)).toBe(10000);
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 1000,
        spells: [{ id: 'DIVIDE_10' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxSteps: 10, maxCasts: 5 },
    );

    expect(trace.totalSteps).toBe(10);
    expect(trace.truncated).toBe(true);
  });

  it('supports Mode B infinite streaming with forward/backward stepping past sliding window', async () => {
    const wand = {
      actionsPerRound: 1,
      manaMax: 1000,
      spells: [{ id: 'DIVIDE_4' }, { id: 'LIGHT_BULLET' }],
    };

    const bounded = await simulateWand(wand, {}, { maxSteps: 200, maxCasts: 3 });
    const session = await createStreamingSession(wand, {}, {
      mode: 'streaming',
      historyWindowSize: 10, // Tiny window to force checkpoint-based backward re-simulation
      maxCasts: 3,
      maxSteps: 100,
    });

    try {
      let st = await session.stepForward(10);
      expect(st.viewCursor).toBe(10);

      st = await session.stepForward(10);
      expect(st.viewCursor).toBe(20);
      expect(st.windowStartStep).toBe(11);

      // Step backward inside sliding window
      st = await session.stepBackward(1);
      expect(st.viewCursor).toBe(19);
      expect(st.currentEvent?.type).toBe(bounded.events[18].type);

      // Step backward PAST the sliding window (e.g. from 19 back to 4, < windowStartStep 11)
      st = await session.stepBackward(15);
      expect(st.viewCursor).toBe(4);
      expect(st.currentEvent?.stepIndex).toBe(4);
      expect(st.currentEvent?.type).toBe(bounded.events[3].type);
      expect(st.currentEvent?.deck.length).toBe(bounded.events[3].deck.length);

      // Extract bounded range for video export
      const rangeTrace = await session.extractRange(5, 18);
      expect(rangeTrace.events.length).toBe(14);
      expect(rangeTrace.events[0].stepIndex).toBe(5);
      expect(rangeTrace.events[13].stepIndex).toBe(18);

      await expect(session.extractRange(1, 150)).rejects.toThrow(/exceeds maxSteps/);
    } finally {
      session.dispose();
    }
  });

  it('simulates multi-cast multi-divide + RESET wand cleanly without WASM memory faults', async () => {
    const spells = [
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
    ].map((id) => ({ id }));

    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        reloadTime: 20,
        castDelay: 10,
        manaMax: 10000,
        manaChargeSpeed: 10000,
        capacity: 15,
        spells,
      },
      {},
      { maxCasts: 2, maxSteps: 2000 },
    );

    expect(trace.totalCasts).toBe(2);
    expect(trace.totalSteps).toBeGreaterThan(600);
    expect(trace.compressedTrees).toHaveLength(2);
    expect(trace.projectileGroups.length).toBeGreaterThanOrEqual(2);
  });

  it('duplicates Always Cast MANA_REDUCE via RESET across 50 steps without self-loop moves', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        castDelay: 10,
        reloadTime: 20,
        manaMax: 100,
        manaChargeSpeed: 100,
        capacity: 3,
        alwaysCasts: [{ id: 'MANA_REDUCE', isAlwaysCast: true }],
        spells: [{ id: 'BURST_2' }, { id: 'NUKE_GIGA' }, { id: 'RESET' }],
      },
      {},
      { maxSteps: 50, maxCasts: 20 },
    );

    expect(trace.totalSteps).toBe(50);
    expect(trace.truncated).toBe(true);
    expect(trace.totalCasts).toBeGreaterThanOrEqual(2);

    const badMoves = trace.events.filter(
      (e) => e.type === 'card_move' && e.info.source === e.info.dest,
    );
    expect(badMoves).toHaveLength(0);

    const cast1Done = trace.events.find((e) => e.type === 'cast_done' && e.castNumber === 1);
    expect(cast1Done).toBeDefined();
    expect(cast1Done!.deck).toHaveLength(4);
    expect(cast1Done!.deck.some((c) => c.actionId === 'MANA_REDUCE')).toBe(true);
  });

  it('continues past wand reload for multiple casts when stopOnReload is false', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        capacity: 5,
        spells: [
          { id: 'ADD_DEATH_TRIGGER' },
          { id: 'BUCKSHOT' },
          { id: 'LIGHT_BULLET' },
          { id: 'AIR_BULLET' },
          { id: 'ACIDSHOT' },
        ],
      },
      { unlimitedSpells: 'none' },
      { maxSteps: 500, maxCasts: 2, stopOnReload: false },
    );

    expect(trace.totalCasts).toBe(2);
    expect(trace.projectileGroups).toHaveLength(2);
    expect(trace.projectileGroups[0].children).toHaveLength(3);
    expect(trace.projectileGroups[1].children).toHaveLength(3);
    expect(trace.projectileGroups[0].children.every((c) => c.triggerType === 'death_trigger')).toBe(true);
    expect(trace.projectileGroups[1].children.every((c) => c.triggerType === 'death_trigger')).toBe(true);

    const cast2Done = trace.events.find((e) => e.type === 'cast_done' && e.castNumber === 2);
    expect(cast2Done).toBeDefined();
    const acidCard = cast2Done!.deck.find((c) => c.actionId === 'ACIDSHOT');
    expect(acidCard?.usesRemaining).toBe(18);
  });

  it('tracks rootCastState vs current child castState, blockIndex (#0/#1..), and ordered concise extra_entities', async () => {
    const trace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 5000,
        spells: [
          { id: 'DIVIDE_3' },
          { id: 'PINGPONG_PATH' },
          { id: 'ADD_TRIGGER' },
          { id: 'TENTACLE' },
          { id: 'NOLLA' },
          { id: 'LIGHT_BULLET' },
        ],
      },
      {},
      { maxSteps: 500, maxCasts: 1 },
    );

    expect(trace.projectileGroups).toHaveLength(1);
    const rootGroup = trace.projectileGroups[0];
    expect(rootGroup.blockIndex).toBe(0);
    expect(rootGroup.children.length).toBeGreaterThanOrEqual(1);
    expect(rootGroup.children[0].blockIndex).toBe(1);

    const nollaEv = trace.events.find(
      (e) => e.type === 'action_end' && e.info.actionId === 'NOLLA',
    );
    expect(nollaEv).toBeDefined();
    expect(nollaEv!.currentBlockIndex).toBe(1);

    // Root #0 accumulated pingpong_path (via DIVIDE_3) while trigger child #1 accumulated nolla
    const rootExtra = nollaEv!.rootCastState?.extra_entities_list ?? [];
    expect(rootExtra.some((e) => e.id === 'pingpong_path' && e.count === 3)).toBe(true);
    expect(rootExtra.some((e) => e.id === 'nolla')).toBe(false);

    const childExtra = nollaEv!.castState.extra_entities_list ?? [];
    expect(childExtra.some((e) => e.id === 'nolla' && e.count === 1)).toBe(true);
    expect(nollaEv!.castState.last_extra_entity).toBe('nolla');
  });

  it('supports nextCastDelay and emits inter-cast cast_wait with accurate mana & frame recovery', async () => {
    // Case A: Non-reloaded / Cast Delay longer than Recharge -> waitKind = 'cast_delay'
    const delayTrace = await simulateWand(
      {
        actionsPerRound: 1,
        castDelay: 24,
        reloadTime: 10,
        manaMax: 200,
        manaChargeSpeed: 20,
        spells: [{ id: 'SLOW_BULLET' }, { id: 'SLOW_BULLET' }],
      },
      { nextCastDelay: 30, frameNumber: 100 },
      { maxCasts: 2 },
    );

    const delayWait = delayTrace.events.find((e) => e.type === 'cast_wait');
    expect(delayWait).toBeDefined();
    expect(delayWait!.info.waitKind).toBe('cast_delay');
    expect(delayWait!.info.reloaded).toBe(false);
    expect(delayWait!.info.castDelayFrames).toBe(30); // 24 + 6 from SLOW_BULLET
    expect(delayWait!.info.extraDelayFrames).toBe(30);
    expect(delayWait!.info.totalWaitFrames).toBe(60);
    expect(delayWait!.info.prevMana).toBe(170);
    expect(delayWait!.info.manaGain).toBe(20);
    expect(delayWait!.mana).toBe(190);
    expect(delayWait!.info.frameNumber).toBe(160);

    // Case B: Reloaded & Recharge > Cast Delay -> waitKind = 'recharge'
    const rechargeTrace = await simulateWand(
      {
        actionsPerRound: 1,
        castDelay: 4,
        reloadTime: 40,
        manaMax: 200,
        manaChargeSpeed: 20,
        spells: [{ id: 'SLOW_BULLET' }],
      },
      { nextCastDelay: 20 },
      { maxCasts: 2, stopOnReload: false },
    );

    const rechargeWait = rechargeTrace.events.find((e) => e.type === 'cast_wait');
    expect(rechargeWait).toBeDefined();
    expect(rechargeWait!.info.waitKind).toBe('recharge');
    expect(rechargeWait!.info.reloaded).toBe(true);
    expect(rechargeWait!.info.castDelayFrames).toBe(10); // 4 + 6 from SLOW_BULLET
    expect(rechargeWait!.info.reloadFrames).toBe(40);
    expect(rechargeWait!.info.extraDelayFrames).toBe(20);
    expect(rechargeWait!.info.totalWaitFrames).toBe(60);
    expect(rechargeWait!.mana).toBe(190);

    // Case C: Single cast (maxCasts: 1) emits no cast_wait
    const singleTrace = await simulateWand(
      {
        actionsPerRound: 1,
        castDelay: 24,
        reloadTime: 10,
        manaMax: 200,
        manaChargeSpeed: 20,
        spells: [{ id: 'SLOW_BULLET' }, { id: 'SLOW_BULLET' }],
      },
      { nextCastDelay: 30 },
      { maxCasts: 1 },
    );
    expect(singleTrace.events.some((e) => e.type === 'cast_wait')).toBe(false);
  });

  it('compresses large hand discard, reload/wrap, RESET, spell skips, and Mod manual loops while keeping rejections separate', async () => {
    // 1. Large 10-card hand discard & reload each compress into 1 bulk_card_transfer, keeping order_deck separate
    const tenSpells = Array.from({ length: 10 }, () => ({ id: 'LIGHT_BULLET' }));
    const largeTrace = await simulateWand(
      { actionsPerRound: 10, shuffleDeckWhenEmpty: false, manaMax: 1000, capacity: 10, spells: tenSpells },
      {},
      { maxCasts: 1, maxSteps: 500 },
    );
    const bulkHand = largeTrace.events.filter(
      (e) => e.type === 'bulk_card_transfer' && e.info.transferKind === 'hand_to_discarded',
    );
    const bulkReload = largeTrace.events.filter(
      (e) => e.type === 'bulk_card_transfer' && e.info.transferKind === 'discarded_to_deck',
    );
    expect(bulkHand).toHaveLength(1);
    expect(bulkReload).toHaveLength(1);
    expect((bulkHand[0].info.items as unknown[]).length).toBe(10);
    expect((bulkReload[0].info.items as unknown[]).length).toBe(10);
    expect(largeTrace.events.some((e) => e.type === 'order_deck')).toBe(true);

    // 2. Native RESET produces reset_discard (hand+deck->discarded) -> discarded_to_deck -> order_deck
    const resetTrace = await simulateWand(
      {
        actionsPerRound: 1,
        shuffleDeckWhenEmpty: false,
        manaMax: 500,
        spells: [{ id: 'BURST_2' }, { id: 'LIGHT_BULLET' }, { id: 'RESET' }, { id: 'SPITTER' }, { id: 'ARROW' }],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );
    const resetDiscard = resetTrace.events.find(
      (e) => e.type === 'bulk_card_transfer' && e.info.transferKind === 'reset_discard',
    );
    expect(resetDiscard).toBeDefined();
    const resetItems = resetDiscard!.info.items as Array<{ source: string; dest: string }>;
    expect(resetItems.some((i) => i.source === 'hand' && i.dest === 'discarded')).toBe(true);
    expect(resetItems.some((i) => i.source === 'deck' && i.dest === 'discarded')).toBe(true);
    expect(
      resetTrace.events.some(
        (e) => e.type === 'bulk_card_transfer' && e.info.transferKind === 'discarded_to_deck',
      ),
    ).toBe(true);
    expect(resetTrace.events.some((e) => e.type === 'order_deck')).toBe(true);

    // 3. Mod manual loops (both table.insert+hand={} and direct indexing discarded[#discarded+1]=v; discarded={})
    const modLoopTrace = await simulateWand(
      {
        actionsPerRound: 3,
        shuffleDeckWhenEmpty: false,
        manaMax: 500,
        capacity: 5,
        spells: [
          { id: 'LIGHT_BULLET' },
          { id: 'SPITTER' },
          { id: 'MOD_MANUAL_CYCLE' },
          { id: 'ARROW' },
        ],
      },
      {},
      {
        maxCasts: 1,
        maxSteps: 200,
        mods: {
          customSpells: [
            {
              id: 'MOD_MANUAL_CYCLE',
              name: 'Manual Cycle',
              type: 6,
              mana: 0,
              luaActionCode: `
                for _, v in ipairs(hand) do
                  table.insert(discarded, v)
                end
                hand = {}
                for _, v in ipairs(discarded) do
                  deck[#deck + 1] = v
                end
                discarded = {}
              `,
            },
          ],
        },
      },
    );
    const modTransfers = modLoopTrace.events.filter((e) => e.type === 'bulk_card_transfer');
    expect(modTransfers.some((e) => e.info.transferKind === 'hand_to_discarded')).toBe(true);
    expect(modTransfers.some((e) => e.info.transferKind === 'discarded_to_deck')).toBe(true);

    // 4. IF_ENEMY multi-card skip coalesces by default and honors internal coalesceSpellSkips: false
    const ifWand = {
      actionsPerRound: 1,
      manaMax: 500,
      spells: [
        { id: 'IF_ENEMY' },
        { id: 'LIGHT_BULLET' },
        { id: 'SPITTER' },
        { id: 'ARROW' },
        { id: 'IF_END' },
        { id: 'RUBBER_BALL' },
      ],
    };
    const skipCoalesced = await simulateWand(ifWand, { nEnemies: 0 }, { maxCasts: 1 });
    const skipBulk = skipCoalesced.events.find(
      (e) => e.type === 'bulk_card_transfer' && e.info.transferKind === 'spell_skip',
    );
    expect(skipBulk).toBeDefined();
    expect((skipBulk!.info.items as unknown[]).length).toBeGreaterThanOrEqual(3);

    const skipUnmerged = await simulateWand(ifWand, { nEnemies: 0 }, { maxCasts: 1, coalesceSpellSkips: false });
    expect(skipUnmerged.events.some((e) => e.info.transferKind === 'spell_skip' && e.type === 'card_move')).toBe(true);
    expect(skipUnmerged.events.some((e) => e.type === 'bulk_card_transfer' && e.info.transferKind === 'spell_skip')).toBe(false);

    // 5. not_enough_mana & no_uses_left are never merged into bulk_card_transfer
    const rejectTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 100,
        spells: [
          { id: 'BOMB', usesRemaining: 0 },
          { id: 'BOMB', usesRemaining: 0 },
          { id: 'NUKE_GIGA' },
          { id: 'LIGHT_BULLET' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 100 },
    );
    expect(rejectTrace.events.filter((e) => e.type === 'no_uses_left')).toHaveLength(2);
    expect(rejectTrace.events.some((e) => e.type === 'not_enough_mana')).toBe(true);

    // 6. Mode A and Mode B (including backward checkpoint refill & extractRange) match 100%
    const modeBWand = {
      actionsPerRound: 1,
      manaMax: 500,
      spells: [
        { id: 'IF_ENEMY' },
        { id: 'LIGHT_BULLET' },
        { id: 'SPITTER' },
        { id: 'IF_END' },
        { id: 'BURST_2' },
        { id: 'ARROW' },
        { id: 'RUBBER_BALL' },
      ],
    };
    const bounded = await simulateWand(modeBWand, { nEnemies: 0 }, { maxCasts: 2, maxSteps: 200, stopOnReload: false });
    const session = await createStreamingSession(modeBWand, { nEnemies: 0 }, {
      mode: 'streaming',
      historyWindowSize: 10,
      maxCasts: 2,
      maxSteps: 200,
      stopOnReload: false,
    });
    try {
      await session.stepForward(bounded.totalSteps);
      const backStep = Math.max(1, bounded.totalSteps - 14);
      const backState = await session.stepBackward(bounded.totalSteps - backStep);
      expect(backState.viewCursor).toBe(backStep);
      expect(backState.currentEvent?.type).toBe(bounded.events[backStep - 1].type);
      expect(backState.currentEvent?.deck.map((c) => c.instanceId)).toEqual(
        bounded.events[backStep - 1].deck.map((c) => c.instanceId),
      );

      const range = await session.extractRange(1, bounded.totalSteps);
      expect(range.events.map((e) => e.type)).toEqual(bounded.events.map((e) => e.type));
    } finally {
      session.dispose();
    }
  });

  it('registers built-in nobys_things DRAW_EAT via Mod Spell Registry, resolves sprite/aliases, and simulates self-discard/wrap/copy-safety', async () => {
    const catalog = await getSpellCatalog();
    const drawEat = catalog.find((s) => s.id === 'DRAW_EAT');
    expect(drawEat).toBeDefined();
    expect(drawEat?.modId).toBe('nobys_things');
    expect(drawEat?.type).toBe(SpellType.OTHER);
    expect(drawEat?.mana).toBe(0);
    expect(drawEat?.maxUses).toBe(-1);
    expect(drawEat?.nameEn).toBe('Eat 1 draw');
    expect(drawEat?.nameZh).toBe('吃掉1次抽取');
    expect(drawEat?.sprite).toBe('mods/nobys_things/mod_data/images/ui_gfx/eat_draw.png');

    const paths = resolveAssetPaths();
    const spriteFile = resolveVirtualPath(drawEat!.sprite, paths);
    expect(spriteFile).not.toBeNull();
    expect(fs.existsSync(spriteFile!)).toBe(true);

    const translations = new TranslationStore();
    expect(translations.resolveSpellIdByName('Eat 1 draw')).toBe('DRAW_EAT');
    expect(translations.resolveSpellIdByName('吃掉1次抽取')).toBe('DRAW_EAT');

    // 1. Multicast self-discard: BURST_2 draws DRAW_EAT -> DRAW_EAT self-discards -> draws LIGHT_BULLET
    const selfDiscardTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        spells: [{ id: 'BURST_2' }, { id: 'DRAW_EAT' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 100 },
    );
    const drawEatStartIdx = selfDiscardTrace.events.findIndex(
      (e) => e.type === 'action_start' && e.info.actionId === 'DRAW_EAT',
    );
    const drawEatEndIdx = selfDiscardTrace.events.findIndex(
      (e) => e.type === 'action_end' && e.info.actionId === 'DRAW_EAT',
    );
    expect(drawEatStartIdx).toBeGreaterThanOrEqual(0);
    expect(drawEatEndIdx).toBeGreaterThan(drawEatStartIdx + 1);
    const selfDiscardMove = selfDiscardTrace.events[drawEatStartIdx + 1];
    expect(selfDiscardMove.type).toBe('card_move');
    expect(selfDiscardMove.info.actionId).toBe('DRAW_EAT');
    expect(selfDiscardMove.info.source).toBe('hand');
    expect(selfDiscardMove.info.dest).toBe('discarded');
    expect(selfDiscardMove.info.isDraw).toBe(false);
    expect(selfDiscardMove.hand.map((c) => c.actionId)).toEqual(['BURST_2']);
    expect(selfDiscardMove.discarded.map((c) => c.actionId)).toEqual(['DRAW_EAT']);

    // 2. Multicast wrap: BURST_3 draws DRAW_EAT (self-discards) -> LIGHT_BULLET -> wraps DRAW_EAT and casts it again
    const wrapTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        spells: [{ id: 'BURST_3' }, { id: 'DRAW_EAT' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 120 },
    );
    const drawEatExecs = wrapTrace.events.filter(
      (e) => e.type === 'action_start' && e.info.actionId === 'DRAW_EAT',
    );
    expect(drawEatExecs).toHaveLength(2);
    expect(wrapTrace.events.some((e) => e.type === 'card_move' && e.info.actionId === 'DRAW_EAT' && e.info.isWrap === true)).toBe(true);

    // 3. Copy safety: TAU copies DRAW_EAT while hand[#hand] is TAU, so TAU stays in hand
    const copyTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 500,
        spells: [{ id: 'TAU' }, { id: 'DRAW_EAT' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 120 },
    );
    const copyDiscardMoves = copyTrace.events.filter(
      (e) => e.type === 'card_move' && e.info.source === 'hand' && e.info.dest === 'discarded' && e.info.actionId === 'TAU',
    );
    // TAU only leaves hand at end-of-cast cleanup (single card or bulk), never inside DRAW_EAT copy
    const firstDrawEatEnd = copyTrace.events.findIndex(
      (e) => e.type === 'action_end' && e.info.actionId === 'DRAW_EAT',
    );
    expect(firstDrawEatEnd).toBeGreaterThan(0);
    expect(copyTrace.events[firstDrawEatEnd].hand.map((c) => c.actionId)).toContain('TAU');
    expect(copyDiscardMoves.every((_, idx) => idx >= 0)).toBe(true);

    // 4. Programmatic registerModSpell / unregisterModSpell / includeRegisteredMods: false
    registerModSpell({
      id: 'PROGRAMMATIC_SPARK',
      modId: 'unit_test_mod',
      name: 'Programmatic Spark',
      nameZh: '编程火花',
      type: SpellType.PROJECTILE,
      mana: 5,
      luaActionCode: 'add_projectile("data/entities/projectiles/deck/light_bullet.xml")',
    });
    try {
      const regCatalog = await getSpellCatalog();
      expect(regCatalog.some((s) => s.id === 'PROGRAMMATIC_SPARK' && s.modId === 'unit_test_mod')).toBe(true);

      const isolatedCatalog = await getSpellCatalog({
        mods: { includeRegisteredMods: false },
      });
      expect(isolatedCatalog.some((s) => s.id === 'PROGRAMMATIC_SPARK')).toBe(false);
      expect(isolatedCatalog.some((s) => s.id === 'DRAW_EAT')).toBe(false);

      const progTrace = await simulateWand(
        { actionsPerRound: 1, manaMax: 100, spells: [{ id: 'PROGRAMMATIC_SPARK' }] },
        {},
        { maxCasts: 1 },
      );
      expect(progTrace.projectileGroups[0].projectiles).toContain('data/entities/projectiles/deck/light_bullet.xml');
    } finally {
      unregisterModSpell('PROGRAMMATIC_SPARK');
    }
  });

  it('supports 3-state unlimitedSpells mode (none, normal default, all) respecting never_unlimited', async () => {
    const wand = {
      actionsPerRound: 2,
      manaMax: 1000,
      capacity: 2,
      spells: [{ id: 'DIVIDE_10' }, { id: 'BLACK_HOLE' }],
    };

    // Default ('normal'): DIVIDE_10 is infinite (-1), BLACK_HOLE (never_unlimited) stays finite (3 -> 2)
    const defaultTrace = await simulateWand(wand, {}, { maxCasts: 1, maxSteps: 100 });
    expect(defaultTrace.startDeck.map((c) => c.usesRemaining)).toEqual([-1, 3]);
    expect(defaultTrace.events.some((e) => e.type === 'uses_changed' && e.info.usesRemaining === 2)).toBe(true);

    // Explicit 'normal' behaves identically to default
    const normalTrace = await simulateWand(wand, { unlimitedSpells: 'normal' }, { maxCasts: 1, maxSteps: 100 });
    expect(normalTrace.startDeck.map((c) => c.usesRemaining)).toEqual([-1, 3]);

    // 'none': both DIVIDE_10 (max_uses 5) and BLACK_HOLE (max_uses 3) stay finite
    const noneTrace = await simulateWand(wand, { unlimitedSpells: 'none' }, { maxCasts: 1, maxSteps: 100 });
    expect(noneTrace.startDeck.map((c) => c.usesRemaining)).toEqual([5, 3]);

    // 'all': true unlimited makes BOTH DIVIDE_10 and BLACK_HOLE infinite (-1) with no uses_changed
    const allTrace = await simulateWand(wand, { unlimitedSpells: 'all' }, { maxCasts: 1, maxSteps: 100 });
    expect(allTrace.startDeck.map((c) => c.usesRemaining)).toEqual([-1, -1]);
    expect(allTrace.events.some((e) => e.type === 'uses_changed')).toBe(false);
  });

  it('tracks recursionLevel/recursionLimited and Divide iteration/iterationLimited accurately in compressed trees', async () => {
    // 1. Recursive chain: TAU(r:0) -> GAMMA(r:1) -> OMEGA(r:2) -> TAU(blocked at r:3, recursionLimited: true)
    const recTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 5000,
        capacity: 4,
        spells: [{ id: 'TAU' }, { id: 'GAMMA' }, { id: 'LIGHT_BULLET' }, { id: 'OMEGA' }],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );
    const tauRoot = recTrace.compressedTrees[0].children.find((c) => c.actionId === 'TAU');
    expect(tauRoot?.recursionLevel).toBe(0);
    expect(tauRoot?.recursionLimited).toBeUndefined();

    const gammaNode = tauRoot?.children.find((c) => c.actionId === 'GAMMA');
    expect(gammaNode?.recursionLevel).toBe(1);
    expect(gammaNode?.recursionLimited).toBeUndefined();

    const omegaNode = gammaNode?.children.find((c) => c.actionId === 'OMEGA');
    expect(omegaNode?.recursionLevel).toBe(2);
    expect(omegaNode?.recursionLimited).toBeUndefined();

    const blockedTau = omegaNode?.children.find((c) => c.actionId === 'TAU');
    expect(blockedTau?.recursionLimited).toBe(true);
    expect(blockedTau?.recursionLevel).toBe(3);
    expect(blockedTau?.edgeType).toBe('copy');

    // Non-recursive spell has no recursionLevel or iteration
    const sparkNode = omegaNode?.children.find((c) => c.actionId === 'LIGHT_BULLET');
    expect(sparkNode?.recursionLevel).toBeUndefined();
    expect(sparkNode?.iteration).toBeUndefined();

    // 2. Divide By 10 chain: i:1 -> i:2 -> i:3 (iterationLimited: true)
    const div10Trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 5000,
        capacity: 4,
        spells: [{ id: 'DIVIDE_10' }, { id: 'DIVIDE_10' }, { id: 'DIVIDE_10' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 1000 },
    );
    const d1 = div10Trace.compressedTrees[0].children.find((c) => c.actionId === 'DIVIDE_10');
    expect(d1?.iteration).toBe(1);
    expect(d1?.iterationLimited).toBeUndefined();
    const d2 = d1?.children.find((c) => c.actionId === 'DIVIDE_10');
    expect(d2?.iteration).toBe(2);
    expect(d2?.iterationLimited).toBeUndefined();
    const d3 = d2?.children.find((c) => c.actionId === 'DIVIDE_10');
    expect(d3?.iteration).toBe(3);
    expect(d3?.iterationLimited).toBe(true);
    expect(d3?.repeatCount).toBe(10);

    // 3. Divide By 2 chain: limit is iter >= 5 (i:4 is NOT limited, i:5 IS limited)
    const div2Trace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 5000,
        capacity: 6,
        spells: [
          { id: 'DIVIDE_2' },
          { id: 'DIVIDE_2' },
          { id: 'DIVIDE_2' },
          { id: 'DIVIDE_2' },
          { id: 'DIVIDE_2' },
          { id: 'LIGHT_BULLET' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 500 },
    );
    let cur = div2Trace.compressedTrees[0].children[0];
    expect(cur.iteration).toBe(1);
    expect(cur.iterationLimited).toBeUndefined();
    cur = cur.children[0];
    expect(cur.iteration).toBe(2);
    expect(cur.iterationLimited).toBeUndefined();
    cur = cur.children[0];
    expect(cur.iteration).toBe(3);
    expect(cur.iterationLimited).toBeUndefined();
    cur = cur.children[0];
    expect(cur.iteration).toBe(4);
    expect(cur.iterationLimited).toBeUndefined();
    cur = cur.children[0];
    expect(cur.actionId).toBe('DIVIDE_2');
    expect(cur.iteration).toBe(5);
    expect(cur.iterationLimited).toBe(true);
  });

  it('captures fine-grained preMicroOps (stat, extra, projectile triggers, draw/skip, act) and merges folded stepIndices', async () => {
    // 1. Stat (add/mul/set), shot_effects.recoil_knockback, current_reload_time, extra_entities, triggered projectiles, draw
    const trace = await simulateWand(
      {
        actionsPerRound: 3,
        manaMax: 1000,
        capacity: 5,
        spells: [
          { id: 'DAMAGE' }, // +damage, +cast delay, +extra_entities (tinyspark_yellow), +recoil_knockback, draw(1)
          { id: 'CHAINSAW' }, // projectile, fire_rate_wait = 0 (set), spread + 6, current_reload_time - 10
          { id: 'BULLET_TRIGGER' }, // trigger projectile + recoil_knockback + 23 + draw(1) from trigger
          { id: 'SPITTER_TIMER' }, // timer projectile + draw(1)
          { id: 'LIGHT_BULLET' },
        ],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );

    const allMicroOps = trace.events.flatMap((e) => e.preMicroOps ?? []);

    // DAMAGE: tinyspark_yellow extra_entities + draw(1) + recoil_knockback
    expect(
      allMicroOps.some(
        (m) => m.kind === 'extra' && m.field === 'extra_entities' && m.entities.includes('tinyspark_yellow'),
      ),
    ).toBe(true);

    // CHAINSAW: c.fire_rate_wait = 0 (direct set) + current_reload_time (global)
    expect(
      allMicroOps.some(
        (m) => m.kind === 'stat' && m.scope === 'c' && m.field === 'fire_rate_wait' && m.op === 'set' && m.newValue === 0,
      ),
    ).toBe(true);
    expect(
      allMicroOps.some(
        (m) => m.kind === 'stat' && m.scope === 'global' && m.field === 'current_reload_time',
      ),
    ).toBe(true);

    // BULLET_TRIGGER: shot_effects.recoil_knockback + projectile triggerType 'trigger'
    expect(
      allMicroOps.some(
        (m) => m.kind === 'stat' && m.scope === 'shot_effects' && m.field === 'recoil_knockback' && m.op === 'add' && m.delta === 23,
      ),
    ).toBe(true);
    const trigProj = trace.events.find(
      (e) => e.type === 'projectile_add' && String(e.info.entityFilename ?? '').includes('bullet.xml'),
    );
    expect(trigProj?.info.triggerType).toBe('trigger');

    // SPITTER_TIMER: projectile triggerType 'timer' with timerFrames
    const timerProj = trace.events.find(
      (e) => e.type === 'projectile_add' && String(e.info.entityFilename ?? '').includes('spitter'),
    );
    expect(timerProj?.info.triggerType).toBe('timer');
    expect(Number(timerProj?.info.timerFrames ?? 0)).toBeGreaterThan(0);

    // 2. DIVIDE_3 -> DAMAGE -> LIGHT_BULLET: captures ACT, blocked Draw(1) [SKIP]
    const divTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 1000,
        capacity: 3,
        spells: [{ id: 'DIVIDE_3' }, { id: 'DAMAGE' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );
    const divMicroOps = divTrace.events.flatMap((e) => e.preMicroOps ?? []);
    expect(divMicroOps.some((m) => m.kind === 'act' && m.targetActionId === 'DAMAGE')).toBe(true);
    expect(divMicroOps.some((m) => m.kind === 'draw' && m.count === 1 && m.skipped === true)).toBe(true);

    // 2b. DIVIDE_3 -> LIGHT_BULLET: all 3 iterations fold into x3, testing once vs all
    const div3SameTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 1000,
        capacity: 2,
        spells: [{ id: 'DIVIDE_3' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );
    const onceSteps = resolveSpotlightActionSteps(div3SameTrace.compressedTrees, [
      { target: '@1/DIVIDE_3/DIV:LIGHT_BULLET', mode: 'once' },
    ]);
    const allSteps = resolveSpotlightActionSteps(div3SameTrace.compressedTrees, [
      { target: '@1/DIVIDE_3/DIV:LIGHT_BULLET', mode: 'all' },
    ]);
    expect(onceSteps.size).toBe(1);
    expect(allSteps.size).toBe(3);

    // 3. Folded subtree recursive stepIndices merge: DIVIDE_2 -> DIVIDE_2 -> LIGHT_BULLET
    const nestedFoldTrace = await simulateWand(
      {
        actionsPerRound: 1,
        manaMax: 1000,
        capacity: 3,
        spells: [{ id: 'DIVIDE_2' }, { id: 'DIVIDE_2' }, { id: 'LIGHT_BULLET' }],
      },
      {},
      { maxCasts: 1, maxSteps: 200 },
    );
    const innerLeafStepsAll = resolveSpotlightActionSteps(nestedFoldTrace.compressedTrees, [
      { target: '@1/DIVIDE_2/DIVIDE_2/DIV:LIGHT_BULLET', mode: 'all' },
    ]);
    // Outer DIVIDE_2 calls inner DIVIDE_2 twice, each calling LIGHT_BULLET twice = 4 invocations total
    expect(innerLeafStepsAll.size).toBe(4);
  });
});
