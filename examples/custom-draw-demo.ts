import { defineScene } from 'noita-mae';

/**
 * Standalone custom animation example directly invoking atomic animation primitives.
 */
export default defineScene(async (ctx) => {
  ctx.stage.setVisibleModules(['deckFlow', 'evalTree']);
  ctx.stage.initDeck(['BURST_3', 'DAMAGE', 'LIGHT_BULLET', 'LIGHT_BULLET_TRIGGER']);

  await ctx.anim.growTreeNode({
    rowId: 'cast_1',
    parentRowId: null,
    actionId: 'CAST_ROOT',
    castNumber: 1,
    edgeType: 'root',
  });

  await ctx.anim.parallel(
    ctx.anim.drawSpell({ fromIndex: 0 }),
    ctx.anim.growTreeNode({
      rowId: 'r1',
      parentRowId: 'cast_1',
      actionId: 'BURST_3',
      edgeType: 'draw',
    }),
  );

  await ctx.anim.parallel(
    ctx.anim.drawSpell({ fromIndex: 0 }),
    ctx.anim.growTreeNode({
      rowId: 'r2',
      parentRowId: 'r1',
      actionId: 'DAMAGE',
      edgeType: 'draw',
    }),
  );

  await ctx.anim.discardHand();
  await ctx.anim.wrapDiscardToDeck();
});
