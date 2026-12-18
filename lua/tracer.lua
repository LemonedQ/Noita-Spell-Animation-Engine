-- NoitaMAE high-fidelity gun.lua instrumentation & coroutine stepper
-- References WandDBG/files/debugger.lua and NathanSnail/wand_eval_tree

dofile("data/scripts/gun/gun.lua")

local __raw_table_insert = table.insert
local __raw_table_remove = table.remove

local __divide_iteration_limits = {
  DIVIDE_2 = 5,
  DIVIDE_3 = 4,
  DIVIDE_4 = 4,
  DIVIDE_10 = 3,
}

local function copy_table_shallow(src)
  local dst = {}
  if src == nil then return dst end
  for k, v in pairs(src) do
    dst[k] = v
  end
  return dst
end

local function copy_list(src)
  local dst = {}
  if src == nil then return dst end
  for i = 1, #src do
    dst[i] = src[i]
  end
  return dst
end

local function serialize_cards(list)
  local out = {}
  if list == nil then return out end
  for i = 1, #list do
    local a = list[i]
    out[i] = {
      instanceId = a.__mae_instance_id or a.inventoryitem_id or i,
      actionId = a.id or "",
      deckIndex = a.deck_index or 0,
      usesRemaining = a.uses_remaining ~= nil and a.uses_remaining or -1,
      isAlwaysCast = a.permanently_attached == true,
      sprite = a.sprite or "",
      type = a.type or 0,
      mana = a.mana ~= nil and a.mana or 10,
    }
  end
  return out
end

local function extract_extra_entity_id(raw_path)
  local trimmed = tostring(raw_path or ""):match("^%s*(.-)%s*$")
  if trimmed == nil or trimmed == "" then
    return ""
  end
  local base = trimmed:gsub("^.*[/\\]", "")
  base = base:gsub("%.[xX][mM][lL]$", "")
  return base
end

local function serialize_cast_state(cs, shot_type_val, timer_val)
  if cs == nil then return {} end
  local extra = {}
  local extra_list = {}
  local last_extra = nil

  if type(cs.extra_entities) == "table" then
    if type(cs.extra_entities.__order) == "table" and type(cs.extra_entities.__counts) == "table" then
      for _, id in ipairs(cs.extra_entities.__order) do
        local cnt = cs.extra_entities.__counts[id] or 0
        if cnt > 0 then
          extra[id] = cnt
          __raw_table_insert(extra_list, { id = id, count = cnt })
        end
      end
      last_extra = cs.extra_entities.__last_key
    else
      for k, v in pairs(cs.extra_entities) do
        if k ~= "__order" and k ~= "__counts" and k ~= "__last_key" then
          extra[k] = v
          __raw_table_insert(extra_list, { id = tostring(k), count = tonumber(v) or 1 })
        end
      end
    end
  elseif type(cs.extra_entities) == "string" and cs.extra_entities ~= "" then
    for token in string.gmatch(cs.extra_entities, "[^,]+") do
      local id = extract_extra_entity_id(token)
      if id ~= "" then
        if extra[id] == nil then
          __raw_table_insert(extra_list, { id = id, count = 1 })
          extra[id] = 1
        else
          extra[id] = extra[id] + 1
          for _, entry in ipairs(extra_list) do
            if entry.id == id then
              entry.count = extra[id]
              break
            end
          end
        end
        last_extra = id
      end
    end
  end

  return {
    action_id = cs.action_id or "",
    action_type = cs.action_type or 0,
    action_mana_drain = cs.action_mana_drain or 0,
    action_draw_many_count = cs.action_draw_many_count or 0,
    state_shuffled = cs.state_shuffled == true,
    state_cards_drawn = cs.state_cards_drawn or 0,
    state_discarded_action = cs.state_discarded_action == true,
    state_destroyed_action = cs.state_destroyed_action == true,
    fire_rate_wait = cs.fire_rate_wait or 0,
    reload_time = cs.reload_time or 0,
    speed_multiplier = cs.speed_multiplier or 1.0,
    child_speed_multiplier = cs.child_speed_multiplier or 1.0,
    dampening = cs.dampening or 1,
    explosion_radius = cs.explosion_radius or 0,
    spread_degrees = cs.spread_degrees or 0,
    pattern_degrees = cs.pattern_degrees or 0,
    screenshake = cs.screenshake or 0,
    recoil = cs.recoil or 0,
    damage_melee_add = cs.damage_melee_add or 0,
    damage_projectile_add = cs.damage_projectile_add or 0,
    damage_electricity_add = cs.damage_electricity_add or 0,
    damage_fire_add = cs.damage_fire_add or 0,
    damage_explosion_add = cs.damage_explosion_add or 0,
    damage_ice_add = cs.damage_ice_add or 0,
    damage_slice_add = cs.damage_slice_add or 0,
    damage_healing_add = cs.damage_healing_add or 0,
    damage_curse_add = cs.damage_curse_add or 0,
    damage_drill_add = cs.damage_drill_add or 0,
    damage_null_all = cs.damage_null_all or 0,
    damage_critical_chance = cs.damage_critical_chance or 0,
    damage_critical_multiplier = cs.damage_critical_multiplier or 0,
    explosion_damage_to_materials = cs.explosion_damage_to_materials or 0,
    knockback_force = cs.knockback_force or 0,
    lightning_count = cs.lightning_count or 0,
    material = cs.material or "",
    material_amount = cs.material_amount or 0,
    trail_material = cs.trail_material or "",
    trail_material_amount = cs.trail_material_amount or 0,
    bounces = cs.bounces or 0,
    gravity = cs.gravity or 0,
    light = cs.light or 0,
    blood_count_multiplier = cs.blood_count_multiplier or 1.0,
    gore_particles = cs.gore_particles or 0,
    ragdoll_fx = cs.ragdoll_fx or 0,
    friendly_fire = cs.friendly_fire == true,
    physics_impulse_coeff = cs.physics_impulse_coeff or 0,
    lifetime_add = cs.lifetime_add or 0,
    extra_entities = extra,
    extra_entities_list = extra_list,
    last_extra_entity = last_extra,
    game_effect_entities = cs.game_effect_entities or "",
    projectiles = copy_list(cs.projectiles),
    shot_type = shot_type_val or "root",
    timer = timer_val or 0,
  }
end

-- Build action lookup table and support custom virtual spells
local __action_by_id = {}
local function rebuild_action_index()
  __action_by_id = {}
  for _, a in ipairs(actions) do
    __action_by_id[a.id] = a
  end
end

function __mae_register_custom_spell(def)
  local existing = __action_by_id[def.id]
  local fn
  if def.luaActionCode and def.luaActionCode ~= "" then
    local src = def.luaActionCode
    if not string.find(src, "return%s+function") and not string.find(src, "^%s*function%s*%(") then
      src = "return function(recursion_level, iteration)\n" .. src .. "\nend"
    elseif string.find(src, "^%s*function%s*%(") then
      src = "return " .. src
    end
    local chunk, err = load(src, "@custom_spell:" .. tostring(def.id))
    if chunk == nil then
      error("Invalid custom spell Lua code for " .. tostring(def.id) .. ": " .. tostring(err))
    end
    fn = chunk()
  else
    fn = function()
      if def.relatedProjectiles and #def.relatedProjectiles > 0 then
        add_projectile(def.relatedProjectiles[1])
      elseif def.type == ACTION_TYPE_PROJECTILE or def.type == ACTION_TYPE_STATIC_PROJECTILE then
        add_projectile("data/entities/projectiles/deck/light_bullet.xml")
      end
    end
  end

  local action_obj = existing or {}
  action_obj.id = def.id
  action_obj.name = def.name or def.id
  action_obj.description = def.description or ""
  action_obj.sprite = def.sprite or "data/ui_gfx/gun_actions/light_bullet.png"
  action_obj.type = def.type ~= nil and def.type or ACTION_TYPE_PROJECTILE
  action_obj.mana = def.mana ~= nil and def.mana or 10
  action_obj.max_uses = def.maxUses ~= nil and def.maxUses or -1
  action_obj.never_unlimited = def.neverUnlimited == true
  action_obj.recursive = def.recursive == true
  action_obj.iteration_limit = def.iterationLimit
  action_obj.related_projectiles = def.relatedProjectiles
  action_obj.original_action = fn
  action_obj.action = fn
  __mae_wrap_action(action_obj, false, true)

  if existing == nil then
    __raw_table_insert(actions, action_obj)
  end
  rebuild_action_index()
end

function __mae_get_spell_catalog()
  local list = {}
  for _, a in ipairs(actions) do
    __raw_table_insert(list, {
      id = a.id,
      nameKey = a.name or "",
      descriptionKey = a.description or "",
      type = a.type or 0,
      mana = a.mana ~= nil and a.mana or 10,
      maxUses = a.max_uses ~= nil and a.max_uses or -1,
      recursive = a.recursive == true,
      sprite = a.sprite or "",
      relatedProjectiles = a.related_projectiles,
    })
  end
  return list
end

-- Instrumentation state (active during stepper execution)
local __active_tracer = nil

local function ensure_card_instance_id(tracer, card)
  if card == nil then return 0 end
  if card.__mae_instance_id == nil then
    tracer.instance_counter = (tracer.instance_counter or 0) + 1
    card.__mae_instance_id = tracer.instance_counter
  end
  return card.__mae_instance_id
end

local function snapshot_zone_list(tracer, list)
  local out = {}
  if list == nil then return out end
  for i = 1, #list do
    local card = list[i]
    ensure_card_instance_id(tracer, card)
    out[i] = card
  end
  return out
end

local function snapshot_zones(tracer)
  return {
    deck = snapshot_zone_list(tracer, deck),
    hand = snapshot_zone_list(tracer, hand),
    discarded = snapshot_zone_list(tracer, discarded),
  }
end

local function has_cross_zone_duplicates()
  local seen = {}
  local zones = { deck, hand, discarded }
  for z = 1, 3 do
    local list = zones[z]
    if list ~= nil then
      local zone_seen = {}
      for i = 1, #list do
        local card = list[i]
        if card ~= nil then
          if seen[card] ~= nil and zone_seen[card] == nil then
            return true
          end
          zone_seen[card] = true
        end
      end
      for card, _ in pairs(zone_seen) do
        seen[card] = true
      end
    end
  end
  return false
end

local function reconcile_zone_diff(tracer, kind_hint)
  if tracer == nil or tracer.reconciling or tracer.suppress_zone_watch then
    return
  end
  if has_cross_zone_duplicates() then
    return
  end
  local prev = tracer.committed_zones
  if prev == nil then
    tracer.committed_zones = snapshot_zones(tracer)
    tracer.inserted_actions = {}
    tracer.removed_actions = {}
    return
  end

  tracer.reconciling = true

  local live_zone = {}
  local live_index = {}
  local live_lists = {
    { name = "deck", list = deck },
    { name = "hand", list = hand },
    { name = "discarded", list = discarded },
  }
  for _, z in ipairs(live_lists) do
    if z.list ~= nil then
      for i = 1, #z.list do
        local card = z.list[i]
        if card ~= nil then
          ensure_card_instance_id(tracer, card)
          if live_zone[card] == nil then
            live_zone[card] = z.name
            live_index[card] = i - 1
          end
        end
      end
    end
  end

  local items = {}
  local move_sources = {}
  local move_dests = {}
  local prev_order = {
    { name = "hand", list = prev.hand },
    { name = "deck", list = prev.deck },
    { name = "discarded", list = prev.discarded },
  }

  for _, z in ipairs(prev_order) do
    for i = 1, #z.list do
      local card = z.list[i]
      local dst = live_zone[card]
      local inst_id = ensure_card_instance_id(tracer, card)
      if dst ~= nil and dst ~= z.name then
        __raw_table_insert(items, {
          kind = "move",
          actionId = card.id or "",
          instanceId = inst_id,
          source = z.name,
          dest = dst,
          fromIndex = i - 1,
          toIndex = live_index[card],
          isWrap = (z.name == "discarded" and dst == "deck" and tracer.is_wrapping == true),
        })
        move_sources[z.name] = true
        move_dests[dst] = true
      elseif dst == nil and z.name == "hand" then
        __raw_table_insert(items, {
          kind = (card.permanently_attached ~= nil) and "remove_always_cast" or "remove_depleted",
          actionId = card.id or "",
          instanceId = inst_id,
          source = "hand",
          fromIndex = i - 1,
        })
        move_sources["hand"] = true
      end
    end
  end

  tracer.inserted_actions = {}
  tracer.removed_actions = {}
  tracer.reconciling = false

  if #items == 0 then
    tracer.committed_zones = snapshot_zones(tracer)
    return
  end

  if #items == 1 then
    local item = items[1]
    if item.kind == "move" then
      local is_draw = (item.source == "deck" and item.dest == "hand")
      local tk = nil
      if not is_draw then
        if item.source == "deck" and item.dest == "discarded" then
          tk = "spell_skip"
        elseif item.source == "hand" and item.dest == "discarded" then
          tk = "hand_to_discarded"
        elseif item.source == "discarded" and item.dest == "deck" then
          tk = "discarded_to_deck"
        end
      end
      tracer.emit("card_move", {
        actionId = item.actionId,
        instanceId = item.instanceId,
        source = item.source,
        dest = item.dest,
        fromIndex = item.fromIndex + 1,
        isWrap = item.isWrap == true,
        isDraw = is_draw,
        transferKind = tk,
        ownerNodeId = tracer.current_node and tracer.current_node.nodeId or nil,
        ownerActionId = tracer.current_node and tracer.current_node.action_id or nil,
      })
    elseif item.kind == "remove_always_cast" then
      tracer.emit("always_cast_remove", {
        actionId = item.actionId,
        instanceId = item.instanceId,
      })
    else
      tracer.emit("depleted_card_remove", {
        actionId = item.actionId,
        instanceId = item.instanceId,
      })
    end
    return
  end

  local transfer_kind = kind_hint
  if transfer_kind == nil then
    local source_count = 0
    for _, _ in pairs(move_sources) do
      source_count = source_count + 1
    end
    if source_count > 1 and move_dests["discarded"] then
      transfer_kind = "reset_discard"
    elseif move_sources["hand"] and not move_sources["deck"] and not move_sources["discarded"] then
      transfer_kind = "hand_to_discarded"
    elseif move_sources["discarded"] and move_dests["deck"] and not move_sources["hand"] and not move_sources["deck"] then
      transfer_kind = "discarded_to_deck"
    else
      transfer_kind = "spell_skip"
    end
  end

  tracer.emit("bulk_card_transfer", {
    transferKind = transfer_kind,
    isWrap = (transfer_kind == "discarded_to_deck" and tracer.is_wrapping == true),
    items = items,
    ownerNodeId = tracer.current_node and tracer.current_node.nodeId or nil,
    ownerActionId = tracer.current_node and tracer.current_node.action_id or nil,
  })
end

function __mae_wrap_action(action, is_always_cast, force_rewrap)
  if action.__mae_wrapped and not is_always_cast and not force_rewrap then
    return
  end
  local orig = action.original_action or action.action
  action.original_action = orig
  action.__mae_wrapped = true

  action.action = function(recursion_level, iteration, ...)
    local tracer = __active_tracer
    if tracer == nil then
      return orig(recursion_level, iteration, ...)
    end

    tracer.node_counter = tracer.node_counter + 1
    local node_id = "n" .. tostring(tracer.node_counter)
    local parent = tracer.current_node

    local edge_type = tracer.current_explanation
    if edge_type == "draw" and tracer.pending_shot_edge ~= nil then
      edge_type = tracer.pending_shot_edge
    elseif edge_type ~= "draw" and edge_type ~= "always_cast" then
      if tracer.pending_shot_edge ~= nil then
        edge_type = tracer.pending_shot_edge
      elseif parent ~= nil and parent.action_id ~= nil and string.sub(parent.action_id, 1, 7) == "DIVIDE_" then
        edge_type = "divide"
      elseif parent ~= nil and parent.action_id ~= nil then
        edge_type = "copy"
      else
        edge_type = "draw"
      end
    end

    local node = {
      nodeId = node_id,
      parentId = parent and parent.nodeId or nil,
      actionId = action.id,
      action_id = action.id,
      instanceId = action.__mae_instance_id,
      castNumber = tracer.cast_number,
      edgeType = edge_type,
      timerFrames = edge_type == "timer" and (tracer.active_shot_timer or tracer.timeout_frames) or nil,
      recursionLevel = recursion_level or 0,
      iteration = iteration or 1,
      drawStep = (edge_type == "draw" or tracer.current_explanation == "draw") and tracer.draw_step or nil,
      drawTotal = (edge_type == "draw" or tracer.current_explanation == "draw") and tracer.draw_total or nil,
      explanation = tracer.current_explanation,
      pending_shot_edge = tracer.pending_shot_edge,
    }

    if (edge_type == "copy" or edge_type == "divide") and parent ~= nil and parent.nodeId ~= nil and tracer.in_spell_action_body > 0 and not tracer.silent then
      __raw_table_insert(tracer.pending_micro_ops, {
        kind = "act",
        ownerNodeId = parent.nodeId,
        ownerInstanceId = parent.instanceId,
        targetActionId = action.id,
        targetInstanceId = action.__mae_instance_id,
      })
    end

    tracer.current_node = node
    if is_always_cast and tracer.adding_always_cast then
      tracer.adding_always_cast = false
      tracer.emit("always_cast_add", {
        actionId = action.id,
        instanceId = action.__mae_instance_id,
      })
    end

    tracer.current_explanation = action.id
    tracer.pending_shot_edge = nil

    local iter_limit = action.iteration_limit or __divide_iteration_limits[action.id]
    local is_divide = iter_limit ~= nil
    local is_recursive = action.recursive == true

    tracer.emit("action_start", {
      nodeId = node_id,
      parentId = node.parentId,
      actionId = action.id,
      instanceId = action.__mae_instance_id,
      edgeType = edge_type,
      timerFrames = node.timerFrames,
      isRecursive = is_recursive,
      recursionLevel = node.recursionLevel,
      isDivide = is_divide,
      iteration = node.iteration,
      iterationLimited = is_divide and (node.iteration >= iter_limit) or false,
      drawStep = node.drawStep,
      drawTotal = node.drawTotal,
    })

    local args = { ... }
    tracer.in_spell_action_body = tracer.in_spell_action_body + 1
    local ret = action.original_action(recursion_level, iteration, table.unpack(args))

    reconcile_zone_diff(tracer)
    tracer.in_spell_action_body = math.max(0, tracer.in_spell_action_body - 1)

    tracer.emit("action_end", {
      nodeId = node_id,
      actionId = action.id,
      instanceId = action.__mae_instance_id,
      recursionLevel = node.recursionLevel,
      iteration = node.iteration,
    })

    tracer.current_node = parent
    tracer.current_explanation = node.explanation
    tracer.pending_shot_edge = node.pending_shot_edge
    return ret
  end
end

-- Wrap all base actions once
function __mae_refresh_actions()
  for _, action in ipairs(actions) do
    __mae_wrap_action(action, false)
  end
  rebuild_action_index()
end

__mae_refresh_actions()

-- Hook global gun.lua functions once; delegate to __active_tracer when active
local __orig_order_deck = order_deck
local __orig_move_discarded_to_deck = move_discarded_to_deck
local __orig_move_hand_to_discarded = move_hand_to_discarded
local __orig_draw_shot = draw_shot
local __orig_draw_actions = draw_actions
local __orig_draw_action = draw_action
local __orig_check_recursion = check_recursion
local __orig_ConfigGunActionInfo_Init = ConfigGunActionInfo_Init
local __orig_ConfigGunActionInfo_Copy = ConfigGunActionInfo_Copy
local __orig_ConfigGunShotEffects_Init = ConfigGunShotEffects_Init
local __orig_ConfigGunShotEffects_Copy = ConfigGunShotEffects_Copy
local __orig_add_projectile = add_projectile
local __orig_add_projectile_trigger_timer = add_projectile_trigger_timer
local __orig_add_projectile_trigger_hit_world = add_projectile_trigger_hit_world
local __orig_add_projectile_trigger_death = add_projectile_trigger_death

local __cast_state_list_mt = {
  __concat = function(list, b)
    local added = {}
    for token in string.gmatch(tostring(b or ""), "[^,]+") do
      local id = extract_extra_entity_id(token)
      if id ~= "" then
        if list.__counts[id] == nil then
          __raw_table_insert(list.__order, id)
          list.__counts[id] = 1
        else
          list.__counts[id] = list.__counts[id] + 1
        end
        list.__last_key = id
        __raw_table_insert(added, id)
      end
    end
    list.__last_added_entities = added
    return list
  end,
}

local function new_cast_state_list()
  local list = {
    __order = {},
    __counts = {},
    __last_key = nil,
    __last_added_entities = nil,
  }
  setmetatable(list, __cast_state_list_mt)
  return list
end

local __proxy_backing = setmetatable({}, { __mode = "k" })
local __proxy_last_read = setmetatable({}, { __mode = "k" })

local __ignored_c_fields = {
  action_id = true,
  action_name = true,
  action_description = true,
  action_sprite_filename = true,
  action_unidentified_sprite_filename = true,
  action_type = true,
  action_recursive = true,
  action_spawn_level = true,
  action_spawn_probability = true,
  action_spawn_requires_flag = true,
  action_spawn_manual_unlock = true,
  action_max_uses = true,
  custom_xml_file = true,
  action_ai_never_uses = true,
  action_never_unlimited = true,
  action_is_dangerous_blast = true,
  sound_loop_tag = true,
  action_mana_drain = true,
  action_draw_many_count = true,
  state_shuffled = true,
  state_cards_drawn = true,
  state_discarded_action = true,
  state_destroyed_action = true,
  sprite = true,
  projectile_file = true,
  projectiles = true,
}

local __multiplicative_c_fields = {
  speed_multiplier = true,
  child_speed_multiplier = true,
  dampening = true,
  blood_count_multiplier = true,
}

local function serialize_micro_cast_state(tracer)
  local prev_sup = tracer.suppress_micro_watch
  tracer.suppress_micro_watch = true
  local snap = serialize_cast_state(c, tracer.shot_type, tracer.timeout_frames)
  tracer.suppress_micro_watch = prev_sup
  return snap
end

local function extract_entity_list_from_str(str)
  local out = {}
  for token in string.gmatch(tostring(str or ""), "[^,]+") do
    local id = extract_extra_entity_id(token)
    if id ~= "" then
      __raw_table_insert(out, id)
    end
  end
  return out
end

local function wrap_tracked_table(tbl, scope_name, is_c_scope)
  if type(tbl) ~= "table" then return tbl end
  if __proxy_backing[tbl] ~= nil then return tbl end

  local backing = {}
  local keys = {}
  for k, v in pairs(tbl) do
    backing[k] = v
    __raw_table_insert(keys, k)
  end
  for _, k in ipairs(keys) do
    rawset(tbl, k, nil)
  end
  __proxy_backing[tbl] = backing

  setmetatable(tbl, {
    __index = function(t, k)
      local tracer = __active_tracer
      if tracer ~= nil and tracer.in_spell_action_body > 0 and not tracer.suppress_micro_watch and not tracer.silent then
        __proxy_last_read[t] = k
      end
      return backing[k]
    end,
    __newindex = function(t, k, v)
      local old_v = backing[k]
      local tracer = __active_tracer
      local tracking = tracer ~= nil and tracer.in_spell_action_body > 0 and not tracer.suppress_micro_watch and not tracer.silent

      if is_c_scope and k == "extra_entities" then
        if type(v) == "table" and type(v.__last_added_entities) == "table" then
          local added = v.__last_added_entities
          v.__last_added_entities = nil
          backing[k] = v
          if tracking and #added > 0 and tracer.current_node and tracer.current_node.nodeId then
            __raw_table_insert(tracer.pending_micro_ops, {
              kind = "extra",
              ownerNodeId = tracer.current_node.nodeId,
              ownerInstanceId = tracer.current_node.instanceId,
              field = "extra_entities",
              entities = added,
              castState = serialize_micro_cast_state(tracer),
              reloadTime = current_reload_time,
            })
          end
        elseif type(v) == "string" then
          local list = new_cast_state_list()
          local added = extract_entity_list_from_str(v)
          for _, id in ipairs(added) do
            if list.__counts[id] == nil then
              __raw_table_insert(list.__order, id)
              list.__counts[id] = 1
            else
              list.__counts[id] = list.__counts[id] + 1
            end
            list.__last_key = id
          end
          backing[k] = list
          if tracking and #added > 0 and tracer.current_node and tracer.current_node.nodeId then
            __raw_table_insert(tracer.pending_micro_ops, {
              kind = "extra",
              ownerNodeId = tracer.current_node.nodeId,
              ownerInstanceId = tracer.current_node.instanceId,
              field = "extra_entities",
              entities = added,
              castState = serialize_micro_cast_state(tracer),
              reloadTime = current_reload_time,
            })
          end
        else
          backing[k] = v
        end
        __proxy_last_read[t] = nil
        return
      end

      if is_c_scope and k == "game_effect_entities" then
        backing[k] = v
        if tracking and type(v) == "string" and tracer.current_node and tracer.current_node.nodeId then
          local old_str = type(old_v) == "string" and old_v or ""
          local suffix = (#old_str > 0 and string.sub(v, 1, #old_str) == old_str) and string.sub(v, #old_str + 1) or v
          local added = extract_entity_list_from_str(suffix)
          if #added > 0 then
            __raw_table_insert(tracer.pending_micro_ops, {
              kind = "extra",
              ownerNodeId = tracer.current_node.nodeId,
              ownerInstanceId = tracer.current_node.instanceId,
              field = "game_effect_entities",
              entities = added,
              castState = serialize_micro_cast_state(tracer),
              reloadTime = current_reload_time,
            })
          end
        end
        __proxy_last_read[t] = nil
        return
      end

      backing[k] = v
      if tracking and tracer.current_node and tracer.current_node.nodeId and (not is_c_scope or not __ignored_c_fields[k]) then
        local last_k = __proxy_last_read[t]
        local op_kind = nil
        local delta = nil
        local factor = nil

        if last_k ~= k then
          op_kind = "set"
        elseif type(v) == "number" and type(old_v) == "number" then
          if math.abs(v - old_v) > 1e-6 then
            if is_c_scope and __multiplicative_c_fields[k] and math.abs(old_v) > 1e-6 then
              op_kind = "mul"
              factor = v / old_v
            else
              op_kind = "add"
              delta = v - old_v
            end
          end
        elseif v ~= old_v then
          op_kind = "set"
        end

        if op_kind ~= nil then
          __raw_table_insert(tracer.pending_micro_ops, {
            kind = "stat",
            ownerNodeId = tracer.current_node.nodeId,
            ownerInstanceId = tracer.current_node.instanceId,
            scope = scope_name,
            field = tostring(k),
            op = op_kind,
            oldValue = old_v,
            newValue = v,
            delta = delta,
            factor = factor,
            castState = serialize_micro_cast_state(tracer),
            reloadTime = current_reload_time,
          })
        end
      end
      __proxy_last_read[t] = nil
    end,
    __pairs = function()
      return pairs(backing)
    end,
  })
  return tbl
end

local function with_suppressed_micro_watch(fn)
  local tracer = __active_tracer
  if tracer == nil then
    return fn()
  end
  local prev = tracer.suppress_micro_watch
  tracer.suppress_micro_watch = true
  local ok, res = pcall(fn)
  tracer.suppress_micro_watch = prev
  if not ok then error(res) end
  return res
end

ConfigGunActionInfo_Init = function(value)
  wrap_tracked_table(value, "c", true)
  with_suppressed_micro_watch(function()
    value.projectiles = {}
    __orig_ConfigGunActionInfo_Init(value)
    value.extra_entities = new_cast_state_list()
  end)
end

ConfigGunActionInfo_Copy = function(source, dest)
  wrap_tracked_table(dest, "c", true)
  with_suppressed_micro_watch(function()
    dest.projectiles = copy_list(source.projectiles)
    __orig_ConfigGunActionInfo_Copy(source, dest)
    local copied = new_cast_state_list()
    if type(source.extra_entities) == "table" then
      if type(source.extra_entities.__order) == "table" and type(source.extra_entities.__counts) == "table" then
        copied.__order = copy_list(source.extra_entities.__order)
        copied.__counts = copy_table_shallow(source.extra_entities.__counts)
        copied.__last_key = source.extra_entities.__last_key
      else
        for k, v in pairs(source.extra_entities) do
          if k ~= "__order" and k ~= "__counts" and k ~= "__last_key" and k ~= "__last_added_entities" then
            local id = tostring(k)
            __raw_table_insert(copied.__order, id)
            copied.__counts[id] = tonumber(v) or 1
            copied.__last_key = id
          end
        end
      end
    end
    dest.extra_entities = copied
  end)
end

ConfigGunShotEffects_Init = function(value)
  wrap_tracked_table(value, "shot_effects", false)
  with_suppressed_micro_watch(function()
    __orig_ConfigGunShotEffects_Init(value)
  end)
end

ConfigGunShotEffects_Copy = function(source, dest)
  wrap_tracked_table(dest, "shot_effects", false)
  with_suppressed_micro_watch(function()
    __orig_ConfigGunShotEffects_Copy(source, dest)
  end)
end

add_projectile = function(entity_filename)
  local tracer = __active_tracer
  if tracer ~= nil and not tracer.silent then
    tracer.pending_projectile_trigger = { triggerType = "none" }
  end
  local ret = __orig_add_projectile(entity_filename)
  if tracer ~= nil then
    tracer.pending_projectile_trigger = nil
  end
  return ret
end

add_projectile_trigger_timer = function(entity_filename, delay_frames, action_draw_count)
  local tracer = __active_tracer
  if tracer ~= nil and not tracer.silent then
    tracer.pending_projectile_trigger = { triggerType = "timer", timerFrames = delay_frames }
  end
  local ret = __orig_add_projectile_trigger_timer(entity_filename, delay_frames, action_draw_count)
  if tracer ~= nil then
    tracer.pending_projectile_trigger = nil
  end
  return ret
end

add_projectile_trigger_hit_world = function(entity_filename, action_draw_count)
  local tracer = __active_tracer
  if tracer ~= nil and not tracer.silent then
    tracer.pending_projectile_trigger = { triggerType = "trigger" }
  end
  local ret = __orig_add_projectile_trigger_hit_world(entity_filename, action_draw_count)
  if tracer ~= nil then
    tracer.pending_projectile_trigger = nil
  end
  return ret
end

add_projectile_trigger_death = function(entity_filename, action_draw_count)
  local tracer = __active_tracer
  if tracer ~= nil and not tracer.silent then
    tracer.pending_projectile_trigger = { triggerType = "death_trigger" }
  end
  local ret = __orig_add_projectile_trigger_death(entity_filename, action_draw_count)
  if tracer ~= nil then
    tracer.pending_projectile_trigger = nil
  end
  return ret
end

order_deck = function()
  local tracer = __active_tracer
  if tracer == nil then
    return __orig_order_deck()
  end
  reconcile_zone_diff(tracer)
  for i, a in ipairs(deck) do
    a.__mae_temp_index = i
  end
  tracer.in_order_deck = true
  tracer.suppress_zone_watch = true
  __orig_order_deck()
  tracer.suppress_zone_watch = false
  tracer.in_order_deck = false
  local order = {}
  for i, a in ipairs(deck) do
    order[i] = a.__mae_temp_index
    a.__mae_temp_index = nil
  end
  tracer.emit("order_deck", {
    shuffled = gun.shuffle_deck_when_empty == true,
    order = order,
  })
end

move_discarded_to_deck = function()
  local tracer = __active_tracer
  if tracer == nil then
    return __orig_move_discarded_to_deck()
  end
  reconcile_zone_diff(tracer)
  tracer.pending_transfer_kind = "discarded_to_deck"
  __orig_move_discarded_to_deck()
  tracer.pending_transfer_kind = nil
  reconcile_zone_diff(tracer, "discarded_to_deck")
end

move_hand_to_discarded = function()
  local tracer = __active_tracer
  if tracer == nil then
    return __orig_move_hand_to_discarded()
  end
  for _, action in ipairs(hand) do
    local identify = false
    if got_projectiles or (action.type == ACTION_TYPE_OTHER) or (action.type == ACTION_TYPE_UTILITY) then
      if action.uses_remaining > 0 then
        if action.custom_uses_logic then
          -- custom uses logic managed by action itself
        elseif action.is_identified then
          action.uses_remaining = action.uses_remaining - 1
          local reduce_uses = ActionUsesRemainingChanged(action.inventoryitem_id, action.uses_remaining)
          if not reduce_uses then
            action.uses_remaining = action.uses_remaining + 1
          end
        end
      end
      identify = true
    end
    if identify then
      ActionUsed(action.inventoryitem_id)
      action.is_identified = true
    end
  end

  reconcile_zone_diff(tracer)
  tracer.suppress_zone_watch = true
  for _, action in ipairs(hand) do
    if action.uses_remaining ~= 0 or action.custom_uses_logic then
      if action.permanently_attached == nil then
        __raw_table_insert(discarded, action)
      end
    end
  end
  hand = {}
  tracer.suppress_zone_watch = false
  reconcile_zone_diff(tracer, "hand_to_discarded")
end

draw_shot = function(shot, instant_reload_if_empty)
  local tracer = __active_tracer
  if tracer == nil then
    return __orig_draw_shot(shot, instant_reload_if_empty)
  end

  local c_old = c
  c = shot.state

  if c_old ~= c then
    tracer.group_counter = tracer.group_counter + 1
    tracer.cast_block_counter = tracer.cast_block_counter + 1
    local block_idx = tracer.cast_block_counter
    local group_id = "g" .. tostring(tracer.group_counter)
    local parent_group = tracer.current_group
    local new_group = {
      groupId = group_id,
      blockIndex = block_idx,
      castNumber = tracer.cast_number,
      triggerType = tracer.shot_type,
      timerFrames = tracer.shot_type == "timer" and tracer.timeout_frames or nil,
      parentProjectile = tracer.current_projectile ~= "" and tracer.current_projectile or nil,
      projectiles = {},
      children = {},
      castState = nil,
    }
    if parent_group ~= nil then
      __raw_table_insert(parent_group.children, new_group)
    else
      __raw_table_insert(tracer.root_groups, new_group)
    end
    tracer.current_group = new_group

    tracer.emit("new_cast_state", {
      groupId = group_id,
      blockIndex = block_idx,
      parentGroupId = parent_group and parent_group.groupId or nil,
      triggerType = tracer.shot_type,
      timerFrames = new_group.timerFrames,
      parentProjectile = new_group.parentProjectile,
    })

    local prev_shot_edge = tracer.pending_shot_edge
    local prev_owner_exp = tracer.active_shot_owner_exp
    if tracer.shot_type == "trigger" or tracer.shot_type == "timer" or tracer.shot_type == "death_trigger" then
      tracer.active_shot_edge = tracer.shot_type
      tracer.active_shot_timer = tracer.timeout_frames
      tracer.active_shot_owner_exp = tracer.current_explanation
    else
      tracer.active_shot_edge = nil
      tracer.active_shot_timer = nil
      tracer.active_shot_owner_exp = nil
    end

    tracer.pending_shot_edge = tracer.active_shot_edge

    draw_actions(shot.num_of_cards_to_draw, instant_reload_if_empty)
    register_action(shot.state)
    SetProjectileConfigs()

    tracer.pending_shot_edge = prev_shot_edge
    tracer.active_shot_edge = nil
    tracer.active_shot_timer = nil
    tracer.active_shot_owner_exp = prev_owner_exp

    new_group.castState = serialize_cast_state(shot.state, new_group.triggerType, new_group.timerFrames or 0)
    tracer.emit("register_action", {
      groupId = group_id,
      blockIndex = block_idx,
      parentGroupId = parent_group and parent_group.groupId or nil,
      projectiles = copy_list(shot.state.projectiles),
      triggerType = new_group.triggerType,
    })

    tracer.current_group = parent_group
  else
    local root_group = tracer.current_group
    if root_group == nil then
      tracer.group_counter = tracer.group_counter + 1
      local group_id = "g" .. tostring(tracer.group_counter)
      root_group = {
        groupId = group_id,
        blockIndex = 0,
        castNumber = tracer.cast_number,
        triggerType = "root",
        projectiles = {},
        children = {},
        castState = nil,
      }
      __raw_table_insert(tracer.root_groups, root_group)
      tracer.current_group = root_group
    end
    local group_id = root_group.groupId

    shot_structure = {}
    draw_actions(shot.num_of_cards_to_draw, instant_reload_if_empty)
    register_action(shot.state)
    SetProjectileConfigs()

    root_group.castState = serialize_cast_state(shot.state, "root", 0)
    tracer.emit("register_action", {
      groupId = group_id,
      projectiles = copy_list(shot.state.projectiles),
      triggerType = "root",
    })
    tracer.current_group = nil
  end

  c = c_old
end

draw_actions = function(how_many, instant_reload_if_empty)
  local tracer = __active_tracer
  if tracer == nil then
    return __orig_draw_actions(how_many, instant_reload_if_empty)
  end
  if tracer.in_spell_action_body > 0 and not tracer.silent and tracer.current_node and tracer.current_node.nodeId then
    local skipped = (dont_draw_actions == true) or (playing_permanent_card == true and how_many == 1)
    __raw_table_insert(tracer.pending_micro_ops, {
      kind = "draw",
      ownerNodeId = tracer.current_node.nodeId,
      ownerInstanceId = tracer.current_node.instanceId,
      count = how_many or 0,
      skipped = skipped,
    })
  end
  tracer.draw_total = how_many
  tracer.draw_step = 0
  return __orig_draw_actions(how_many, instant_reload_if_empty)
end

draw_action = function(instant_reload_if_empty)
  local tracer = __active_tracer
  if tracer == nil then
    return __orig_draw_action(instant_reload_if_empty)
  end
  reconcile_zone_diff(tracer)
  local old_exp = tracer.current_explanation
  local old_edge = tracer.pending_shot_edge
  local prev_wrapping = tracer.is_wrapping
  if #deck <= 0 and instant_reload_if_empty and (force_stop_draws == false) then
    tracer.is_wrapping = true
  end
  tracer.current_explanation = "draw"
  if tracer.active_shot_edge ~= nil and old_exp == tracer.active_shot_owner_exp then
    tracer.pending_shot_edge = tracer.active_shot_edge
  else
    tracer.pending_shot_edge = nil
  end
  tracer.draw_step = tracer.draw_step + 1
  local out = __orig_draw_action(instant_reload_if_empty)
  if not out then
    tracer.draw_step = tracer.draw_step - 1
  end
  tracer.is_wrapping = prev_wrapping
  tracer.current_explanation = old_exp
  tracer.pending_shot_edge = old_edge
  return out
end

check_recursion = function(data, rec_)
  local rec = __orig_check_recursion(data, rec_)
  local tracer = __active_tracer
  if tracer ~= nil and rec == -1 and data ~= nil then
    tracer.node_counter = tracer.node_counter + 1
    local node_id = "n" .. tostring(tracer.node_counter)
    local parent = tracer.current_node
    local edge_type = "copy"
    if parent ~= nil and parent.action_id ~= nil and string.sub(parent.action_id, 1, 7) == "DIVIDE_" then
      edge_type = "divide"
    end
    tracer.emit("recursion_limit", {
      nodeId = node_id,
      parentId = parent and parent.nodeId or nil,
      actionId = data.id,
      edgeType = edge_type,
      isRecursive = true,
      recursionLevel = (rec_ or 0) + 1,
    })
  end
  return rec
end

-- Override engine callbacks during traced simulation
local __g_proxy_installed = false
local __prev_g_mt = nil
local __zone_store = nil

local function install_traced_callbacks(tracer)
  OnNotEnoughManaForAction = function()
    tracer.pending_discard_reason = "mana"
  end

  ActionUsesRemainingChanged = function(inventoryitem_id, uses_remaining)
    if uses_remaining < 0 then
      return false
    end
    tracer.uses_table[inventoryitem_id] = uses_remaining
    tracer.emit("uses_changed", {
      inventoryitemId = inventoryitem_id,
      usesRemaining = uses_remaining,
    })
    return true
  end

  BeginProjectile = function(entity_filename)
    tracer.current_projectile = entity_filename
    if c.projectiles == nil then c.projectiles = {} end
    __raw_table_insert(c.projectiles, entity_filename)
    if tracer.current_group ~= nil then
      __raw_table_insert(tracer.current_group.projectiles, entity_filename)
    end
    local trig = tracer.pending_projectile_trigger
    tracer.pending_projectile_trigger = nil
    tracer.emit("projectile_add", {
      entityFilename = entity_filename,
      groupId = tracer.current_group and tracer.current_group.groupId or nil,
      nodeId = tracer.current_node and tracer.current_node.nodeId or nil,
      triggerType = trig and trig.triggerType or nil,
      timerFrames = trig and trig.timerFrames or nil,
    })
  end

  EndProjectile = function()
    tracer.current_projectile = ""
  end

  BeginTriggerTimer = function(frames)
    tracer.shot_type = "timer"
    tracer.timeout_frames = frames
    tracer.emit("trigger_begin", {
      triggerType = "timer",
      timerFrames = frames,
      parentProjectile = tracer.current_projectile,
      nodeId = tracer.current_node and tracer.current_node.nodeId or nil,
    })
  end

  BeginTriggerHitWorld = function()
    tracer.shot_type = "trigger"
    tracer.timeout_frames = 0
    tracer.emit("trigger_begin", {
      triggerType = "trigger",
      parentProjectile = tracer.current_projectile,
      nodeId = tracer.current_node and tracer.current_node.nodeId or nil,
    })
  end

  BeginTriggerDeath = function()
    tracer.shot_type = "death_trigger"
    tracer.timeout_frames = 0
    tracer.emit("trigger_begin", {
      triggerType = "death_trigger",
      parentProjectile = tracer.current_projectile,
      nodeId = tracer.current_node and tracer.current_node.nodeId or nil,
    })
  end

  EndTrigger = function()
    tracer.emit("trigger_end", {
      triggerType = tracer.shot_type,
      nodeId = tracer.current_node and tracer.current_node.nodeId or nil,
    })
    tracer.shot_type = "root"
    tracer.timeout_frames = 0
  end

  StartReload = function(reload_frames)
    reconcile_zone_diff(tracer)
    tracer.reloaded = true
    tracer.cast_reloaded = true
    tracer.cast_reload_frames = math.max(0, reload_frames or current_reload_time or 0)
    tracer.emit("reload_start", {
      reloadTime = reload_frames or current_reload_time,
    })
  end

  local function classify_move_kind(src, dst, is_draw)
    if is_draw then return nil end
    if src == "deck" and dst == "discarded" then return "spell_skip" end
    if src == "hand" and dst == "discarded" then return "hand_to_discarded" end
    if src == "discarded" and dst == "deck" then return "discarded_to_deck" end
    return nil
  end

  table.insert = function(t, item)
    if tracer.in_order_deck or tracer.suppress_zone_watch then
      return __raw_table_insert(t, item)
    end
    local table_name = nil
    if t == discarded then table_name = "discarded"
    elseif t == hand then table_name = "hand"
    elseif t == deck then table_name = "deck" end

    if table_name ~= nil then
      local matched = false
      for j, r in ipairs(tracer.removed_actions) do
        if r.action == item then
          local reason = tracer.pending_discard_reason
          if reason == nil and table_name == "discarded" and r.table_name == "deck" and item.uses_remaining == 0 then
            reason = "uses"
          end
          tracer.pending_discard_reason = nil
          __raw_table_remove(tracer.removed_actions, j)
          __raw_table_insert(t, item)
          if reason == "mana" then
            tracer.emit("not_enough_mana", {
              actionId = item.id,
              instanceId = item.__mae_instance_id,
              source = r.table_name,
              dest = table_name,
              fromIndex = r.index,
            })
          elseif reason == "uses" then
            tracer.emit("no_uses_left", {
              actionId = item.id,
              instanceId = item.__mae_instance_id,
              source = r.table_name,
              dest = table_name,
              fromIndex = r.index,
            })
          else
            local is_draw = (r.table_name == "deck" and table_name == "hand")
            tracer.emit("card_move", {
              actionId = item.id,
              instanceId = item.__mae_instance_id,
              source = r.table_name,
              dest = table_name,
              fromIndex = r.index,
              isWrap = tracer.is_wrapping == true,
              isDraw = is_draw,
              transferKind = classify_move_kind(r.table_name, table_name, is_draw),
              ownerNodeId = tracer.current_node and tracer.current_node.nodeId or nil,
              ownerActionId = tracer.current_node and tracer.current_node.action_id or nil,
            })
          end
          matched = true
          break
        end
      end
      if not matched then
        __raw_table_insert(tracer.inserted_actions, { table_name = table_name, action = item })
        return __raw_table_insert(t, item)
      end
      return
    end
    return __raw_table_insert(t, item)
  end

  table.remove = function(t, index)
    if tracer.in_order_deck or tracer.suppress_zone_watch then
      return __raw_table_remove(t, index)
    end
    index = index or #t
    local table_name = nil
    if t == discarded then table_name = "discarded"
    elseif t == hand then table_name = "hand"
    elseif t == deck then table_name = "deck" end

    if table_name ~= nil then
      local item = t[index]
      local matched = false
      for j, r in ipairs(tracer.inserted_actions) do
        if r.action == item then
          __raw_table_remove(tracer.inserted_actions, j)
          local ret = __raw_table_remove(t, index)
          local is_draw = (table_name == "deck" and r.table_name == "hand")
          tracer.emit("card_move", {
            actionId = item.id,
            instanceId = item.__mae_instance_id,
            source = table_name,
            dest = r.table_name,
            fromIndex = index,
            isWrap = tracer.is_wrapping == true,
            isDraw = is_draw,
            transferKind = classify_move_kind(table_name, r.table_name, is_draw),
            ownerNodeId = tracer.current_node and tracer.current_node.nodeId or nil,
            ownerActionId = tracer.current_node and tracer.current_node.action_id or nil,
          })
          matched = true
          return ret
        end
      end
      if not matched then
        __raw_table_insert(tracer.removed_actions, { table_name = table_name, action = item, index = index })
      end
    end
    return __raw_table_remove(t, index)
  end

  if not __g_proxy_installed then
    __prev_g_mt = getmetatable(_G)
    __zone_store = {
      deck = rawget(_G, "deck"),
      hand = rawget(_G, "hand"),
      discarded = rawget(_G, "discarded"),
      current_reload_time = rawget(_G, "current_reload_time"),
      __reload_last_read = false,
    }
    rawset(_G, "deck", nil)
    rawset(_G, "hand", nil)
    rawset(_G, "discarded", nil)
    rawset(_G, "current_reload_time", nil)
    local prev_index = __prev_g_mt and __prev_g_mt.__index or nil
    local prev_newindex = __prev_g_mt and __prev_g_mt.__newindex or nil
    setmetatable(_G, {
      __index = function(t, k)
        if k == "deck" or k == "hand" or k == "discarded" then
          return __zone_store[k]
        end
        if k == "current_reload_time" then
          local active = __active_tracer
          if active ~= nil and active.in_spell_action_body > 0 and not active.suppress_micro_watch and not active.silent then
            __zone_store.__reload_last_read = true
          end
          return __zone_store.current_reload_time
        end
        if type(prev_index) == "function" then
          return prev_index(t, k)
        elseif type(prev_index) == "table" then
          return prev_index[k]
        end
        return nil
      end,
      __newindex = function(t, k, v)
        if k == "deck" or k == "hand" or k == "discarded" then
          __zone_store[k] = v
          local active = __active_tracer
          if active ~= nil and not active.suppress_zone_watch and not active.reconciling and not has_cross_zone_duplicates() then
            reconcile_zone_diff(active, active.pending_transfer_kind)
          end
          return
        end
        if k == "current_reload_time" then
          local old_v = __zone_store.current_reload_time
          __zone_store.current_reload_time = v
          local active = __active_tracer
          if active ~= nil and active.in_spell_action_body > 0 and not active.suppress_micro_watch and not active.silent and active.current_node and active.current_node.nodeId then
            local was_read = __zone_store.__reload_last_read == true
            __zone_store.__reload_last_read = false
            local op_kind = nil
            local delta = nil
            local factor = nil
            if not was_read then
              op_kind = "set"
            elseif type(v) == "number" and type(old_v) == "number" then
              if math.abs(v - old_v) > 1e-6 then
                if math.abs(old_v) > 1e-6 and v ~= 0 and math.abs(v / old_v) <= 0.1 then
                  op_kind = "mul"
                  factor = v / old_v
                else
                  op_kind = "add"
                  delta = v - old_v
                end
              end
            elseif v ~= old_v then
              op_kind = "set"
            end
            if op_kind ~= nil then
              __raw_table_insert(active.pending_micro_ops, {
                kind = "stat",
                ownerNodeId = active.current_node.nodeId,
                ownerInstanceId = active.current_node.instanceId,
                scope = "global",
                field = "current_reload_time",
                op = op_kind,
                oldValue = old_v,
                newValue = v,
                delta = delta,
                factor = factor,
                castState = serialize_micro_cast_state(active),
                reloadTime = v,
              })
            end
          else
            __zone_store.__reload_last_read = false
          end
          return
        end
        if type(prev_newindex) == "function" then
          prev_newindex(t, k, v)
        else
          rawset(t, k, v)
        end
      end,
    })
    __g_proxy_installed = true
  end
end

local function restore_callbacks()
  table.insert = __raw_table_insert
  table.remove = __raw_table_remove
  if __g_proxy_installed then
    setmetatable(_G, __prev_g_mt)
    if __zone_store ~= nil then
      rawset(_G, "deck", __zone_store.deck)
      rawset(_G, "hand", __zone_store.hand)
      rawset(_G, "discarded", __zone_store.discarded)
      rawset(_G, "current_reload_time", __zone_store.current_reload_time)
    end
    __g_proxy_installed = false
    __zone_store = nil
    __prev_g_mt = nil
  end
end

local function resolve_unlimited_mode(env_cfg)
  if env_cfg == nil then return "normal" end
  local u = env_cfg.unlimitedSpells
  if u == nil or u == true then return "normal" end
  if u == false then return "none" end
  local low = string.lower(tostring(u))
  if low == "none" or low == "false" or low == "0" or low == "no" or low == "off" then
    return "none"
  end
  if low == "all" or low == "true_unlimited" or low == "full" or low == "2" then
    return "all"
  end
  return "normal"
end

local function build_card_instance(action_id, instance_id, uses_remaining, is_always_cast, env_cfg)
  local base = __action_by_id[action_id]
  if base == nil then
    error("Unknown Noita spell ID: " .. tostring(action_id))
  end
  local cloned = {}
  clone_action(base, cloned)
  cloned.original_action = base.original_action
  cloned.sprite = base.sprite
  cloned.__mae_instance_id = instance_id
  __mae_wrap_action(cloned, is_always_cast, true)

  if is_always_cast then
    cloned.permanently_attached = true
    cloned.uses_remaining = -1
    cloned.deck_index = nil
  else
    cloned.inventoryitem_id = instance_id
    cloned.is_identified = true
    if uses_remaining ~= nil then
      cloned.uses_remaining = uses_remaining
    elseif base.max_uses ~= nil and base.max_uses ~= -1 and env_cfg and env_cfg.maximizeUses ~= nil then
      cloned.uses_remaining = env_cfg.maximizeUses and base.max_uses or 0
    elseif base.max_uses ~= nil and base.max_uses ~= -1 then
      cloned.uses_remaining = base.max_uses
    else
      cloned.uses_remaining = -1
    end
    if uses_remaining == nil then
      local unlimited_mode = resolve_unlimited_mode(env_cfg)
      if unlimited_mode == "all" then
        cloned.uses_remaining = -1
      elseif unlimited_mode == "normal" and not base.never_unlimited then
        cloned.uses_remaining = -1
      end
    end
  end
  return cloned
end

local function ac_play_actions(action)
  OnActionPlayed(action.id)
  -- Insert directly into hand so initial always-cast placement doesn't register a removable inserted_action before RESET
  __raw_table_insert(hand, action)
  __active_tracer.adding_always_cast = true

  set_current_action(action)
  action.action()

  local is_projectile = false
  if action.type == ACTION_TYPE_PROJECTILE or action.type == ACTION_TYPE_STATIC_PROJECTILE or action.type == ACTION_TYPE_MATERIAL then
    is_projectile = true
    got_projectiles = true
  end

  if is_projectile then
    for _, modifier in ipairs(active_extra_modifiers) do
      extra_modifiers[modifier]()
    end
  end
  current_reload_time = current_reload_time + ACTION_DRAW_RELOAD_TIME_INCREASE
end

local __mae_stepper_seq = 0
local __mae_steppers = {}

function __mae_create_stepper(wand_cfg, env_cfg, checkpoint)
  __mae_reset_env_state(env_cfg)
  if env_cfg and env_cfg.randomSeed ~= nil then
    SetRandomSeed(env_cfg.randomSeed, env_cfg.randomSeed)
  end

  _clear_deck(false)

  local max_casts = tonumber(wand_cfg.maxCasts) or 26
  local stop_on_reload = wand_cfg.stopOnReload ~= false
  local mana_max = tonumber(wand_cfg.manaMax) or 100
  local current_mana = mana_max

  gun = {
    actions_per_round = tonumber(wand_cfg.actionsPerRound) or 1,
    shuffle_deck_when_empty = wand_cfg.shuffleDeckWhenEmpty == true,
    reload_time = tonumber(wand_cfg.reloadTime) or 20,
    deck_capacity = tonumber(wand_cfg.capacity) or 10,
  }

  state_from_game = {}
  ConfigGunActionInfo_Init(state_from_game)
  state_from_game.fire_rate_wait = tonumber(wand_cfg.castDelay) or 10
  state_from_game.spread_degrees = tonumber(wand_cfg.spreadDegrees) or 0
  state_from_game.speed_multiplier = tonumber(wand_cfg.speedMultiplier) or 1.0

  local always_casts = {}
  local start_deck = {}
  local uses_table = {}
  local instance_counter = 0

  if wand_cfg.alwaysCasts then
    for _, slot in ipairs(wand_cfg.alwaysCasts) do
      instance_counter = instance_counter + 1
      local ac = build_card_instance(slot.id, instance_counter, -1, true, env_cfg)
      __raw_table_insert(always_casts, ac)
    end
  end

  if wand_cfg.spells then
    for _, slot in ipairs(wand_cfg.spells) do
      instance_counter = instance_counter + 1
      if slot.isAlwaysCast then
        local ac = build_card_instance(slot.id, instance_counter, -1, true, env_cfg)
        __raw_table_insert(always_casts, ac)
      else
        local card = build_card_instance(slot.id, instance_counter, slot.usesRemaining, false, env_cfg)
        card.deck_index = #deck
        uses_table[card.inventoryitem_id] = card.uses_remaining
        __raw_table_insert(deck, card)
        __raw_table_insert(start_deck, card)
      end
    end
  end

  local tracer = {
    step_index = 0,
    cast_number = 1,
    node_counter = 0,
    group_counter = 0,
    cast_block_counter = 0,
    root_cast_state = nil,
    current_node = nil,
    current_explanation = "root",
    pending_shot_edge = nil,
    shot_type = "root",
    timeout_frames = 0,
    current_projectile = "",
    draw_total = 0,
    draw_step = 0,
    is_wrapping = false,
    adding_always_cast = false,
    pending_discard_reason = nil,
    removed_actions = {},
    inserted_actions = {},
    uses_table = uses_table,
    root_groups = {},
    current_group = nil,
    reloaded = false,
    cast_reloaded = false,
    cast_reload_frames = 0,
    silent = false,
    instance_counter = instance_counter,
    committed_zones = nil,
    reconciling = false,
    suppress_zone_watch = false,
    in_order_deck = false,
    pending_transfer_kind = nil,
    in_spell_action_body = 0,
    suppress_micro_watch = false,
    pending_micro_ops = {},
    pending_projectile_trigger = nil,
  }

  local start_cast_number = 1
  if checkpoint ~= nil then
    tracer.step_index = checkpoint.stepIndex or 0
    start_cast_number = checkpoint.nextCastNumber or 1
    tracer.cast_number = start_cast_number
    current_mana = checkpoint.mana or mana_max
    first_shot = checkpoint.firstShot == true
    current_reload_time = checkpoint.currentReloadTime or gun.reload_time
    if checkpoint.rngState then
      __mae_set_rng_state(checkpoint.rngState)
    end
    if checkpoint.envState then
      __mae_restore_env_state(checkpoint.envState)
    end

    -- Rebuild deck & discarded from saved card states
    local card_by_id = {}
    for _, sc in ipairs(start_deck) do
      card_by_id[sc.__mae_instance_id] = sc
    end
    deck = {}
    for _, saved in ipairs(checkpoint.deck or {}) do
      local cinst = card_by_id[saved.instanceId]
      if cinst ~= nil then
        cinst.uses_remaining = saved.usesRemaining
        cinst.deck_index = saved.deckIndex
        __raw_table_insert(deck, cinst)
      end
    end
    discarded = {}
    for _, saved in ipairs(checkpoint.discarded or {}) do
      local cinst = card_by_id[saved.instanceId]
      if cinst ~= nil then
        cinst.uses_remaining = saved.usesRemaining
        cinst.deck_index = saved.deckIndex
        __raw_table_insert(discarded, cinst)
      end
    end
    hand = {}
    tracer.reloaded = checkpoint.reloaded == true
  else
    first_shot = true
    reloading = false
    start_reload = false
    got_projectiles = false
  end

  tracer.committed_zones = snapshot_zones(tracer)

  local function make_checkpoint_obj(next_cast_num)
    return {
      stepIndex = tracer.step_index,
      nextCastNumber = next_cast_num,
      mana = mana,
      firstShot = first_shot,
      currentReloadTime = current_reload_time,
      reloaded = tracer.reloaded,
      rngState = __mae_get_rng_state(),
      envState = __mae_get_env_state(),
      deck = serialize_cards(deck),
      discarded = serialize_cards(discarded),
    }
  end

  tracer.emit = function(event_type, info, extra_checkpoint)
    tracer.step_index = tracer.step_index + 1
    tracer.committed_zones = snapshot_zones(tracer)
    if tracer.silent then
      tracer.pending_micro_ops = {}
      coroutine.yield({
        stepIndex = tracer.step_index,
        castNumber = tracer.cast_number,
        type = event_type,
        info = info or {},
        castCheckpoint = extra_checkpoint,
      })
      return
    end
    local prev_sup = tracer.suppress_micro_watch
    tracer.suppress_micro_watch = true
    local cs_snap = serialize_cast_state(c, tracer.shot_type, tracer.timeout_frames)
    local root_cs_snap = serialize_cast_state(tracer.root_cast_state or c, "root", 0)
    tracer.suppress_micro_watch = prev_sup
    local micro_ops = (#tracer.pending_micro_ops > 0) and tracer.pending_micro_ops or nil
    tracer.pending_micro_ops = {}
    local ev = {
      stepIndex = tracer.step_index,
      castNumber = tracer.cast_number,
      type = event_type,
      info = info or {},
      mana = mana,
      currentReloadTime = current_reload_time,
      deck = serialize_cards(deck),
      hand = serialize_cards(hand),
      discarded = serialize_cards(discarded),
      castState = cs_snap,
      rootCastState = root_cs_snap,
      currentBlockIndex = tracer.current_group and tracer.current_group.blockIndex or 0,
      rootGroups = event_type == "cast_done" and tracer.root_groups or nil,
      preMicroOps = micro_ops,
      castCheckpoint = extra_checkpoint,
    }
    coroutine.yield(ev)
  end

  local co = coroutine.create(function()
    local cast_limit = max_casts
    local cast_num = start_cast_number

    while (not stop_on_reload or not tracer.reloaded or #deck > #start_deck) and cast_limit > 0 do
      tracer.cast_reloaded = false
      tracer.cast_reload_frames = 0
      tracer.cast_number = cast_num
      tracer.root_groups = {}
      tracer.current_group = nil

      -- Refresh frame seed cleanly if not overridden
      if env_cfg and env_cfg.randomSeed ~= nil and first_shot then
        SetRandomSeed(env_cfg.randomSeed, env_cfg.randomSeed)
      end

      _start_shot(current_mana)
      tracer.root_cast_state = c
      tracer.cast_block_counter = 0
      tracer.group_counter = tracer.group_counter + 1
      local root_group_id = "g" .. tostring(tracer.group_counter)
      local root_group = {
        groupId = root_group_id,
        blockIndex = 0,
        castNumber = cast_num,
        triggerType = "root",
        projectiles = {},
        children = {},
        castState = nil,
      }
      __raw_table_insert(tracer.root_groups, root_group)
      tracer.current_group = root_group

      tracer.emit("cast_start", {
        castNumber = cast_num,
        rootGroupId = root_group_id,
        blockIndex = 0,
        mana = mana,
        actionsPerRound = gun.actions_per_round,
      })

      tracer.current_node = { nodeId = nil, action_id = nil }
      playing_permanent_card = true
      tracer.current_explanation = "always_cast"
      for _, ac in ipairs(always_casts) do
        tracer.instance_counter = tracer.instance_counter + 1
        local ac_clone = {}
        clone_action(ac, ac_clone)
        ac_clone.original_action = ac.original_action
        ac_clone.permanently_attached = true
        ac_clone.uses_remaining = -1
        ac_clone.sprite = ac.sprite
        ac_clone.__mae_instance_id = tracer.instance_counter
        __mae_wrap_action(ac_clone, true)
        handle_mana_addition(ac_clone)
        ac_play_actions(ac_clone)
      end
      playing_permanent_card = false

      tracer.shot_type = "root"
      _draw_actions_for_shot(false)
      _handle_reload()
      reconcile_zone_diff(tracer)

      -- Replenish mana between casts over max(cast_delay, reload_time) + nextCastDelay frames
      local cast_delay_frames = math.max(0, c.fire_rate_wait or 0)
      local reload_frames = tracer.cast_reloaded and math.max(0, tracer.cast_reload_frames or current_reload_time or 0) or 0
      local extra_delay_frames = math.max(0, math.floor(tonumber(env_cfg and env_cfg.nextCastDelay) or 0))
      local has_next_cast = (cast_limit > 1) and (not stop_on_reload or not tracer.reloaded or #deck > #start_deck)

      if has_next_cast then
        local base_wait_frames = math.max(1, cast_delay_frames, reload_frames)
        local total_wait_frames = base_wait_frames + extra_delay_frames
        local wait_kind = (tracer.cast_reloaded and reload_frames > cast_delay_frames) and "recharge" or "cast_delay"

        local prev_mana = mana
        local next_mana = mana
        if total_wait_frames > 0 and wand_cfg.manaChargeSpeed then
          next_mana = math.min(mana_max, mana + (tonumber(wand_cfg.manaChargeSpeed) * total_wait_frames) / 60.0)
        end

        tracer.emit("cast_done", {
          castNumber = cast_num,
          reloaded = tracer.cast_reloaded,
          nextMana = next_mana,
        })

        mana = next_mana
        current_mana = next_mana
        __mae_advance_frame(total_wait_frames)

        local cp = make_checkpoint_obj(cast_num + 1)
        tracer.emit("cast_wait", {
          castNumber = cast_num,
          waitKind = wait_kind,
          castDelayFrames = cast_delay_frames,
          reloadFrames = reload_frames,
          extraDelayFrames = extra_delay_frames,
          totalWaitFrames = total_wait_frames,
          reloaded = tracer.cast_reloaded,
          prevMana = prev_mana,
          nextMana = next_mana,
          manaGain = next_mana - prev_mana,
          frameNumber = GameGetFrameNum(),
        }, cp)
      else
        local next_mana = mana
        local recharge_frames = math.max(cast_delay_frames, reload_frames)
        if recharge_frames > 0 and wand_cfg.manaChargeSpeed then
          next_mana = math.min(mana_max, mana + (tonumber(wand_cfg.manaChargeSpeed) * recharge_frames) / 60.0)
        end
        current_mana = next_mana

        local cp = make_checkpoint_obj(cast_num + 1)
        tracer.emit("cast_done", {
          castNumber = cast_num,
          reloaded = tracer.cast_reloaded,
          nextMana = next_mana,
        }, cp)
      end

      cast_num = cast_num + 1
      cast_limit = cast_limit - 1
    end

    restore_callbacks()
    __active_tracer = nil
    return nil
  end)

  __mae_stepper_seq = __mae_stepper_seq + 1
  local sid = __mae_stepper_seq
  __mae_steppers[sid] = {
    co = co,
    tracer = tracer,
  }

  return {
    stepperId = sid,
    startDeck = serialize_cards(start_deck),
    alwaysCasts = serialize_cards(always_casts),
    initialCheckpoint = make_checkpoint_obj(start_cast_number),
  }
end

function __mae_dispose_stepper(stepper_id)
  if stepper_id ~= nil then
    __mae_steppers[stepper_id] = nil
  end
end

function __mae_next_step(stepper_id, lightweight)
  local entry = __mae_steppers[stepper_id]
  if entry == nil or coroutine.status(entry.co) == "dead" then
    __mae_steppers[stepper_id] = nil
    return nil
  end
  entry.tracer.silent = lightweight == true
  __active_tracer = entry.tracer
  install_traced_callbacks(entry.tracer)
  local ok, val = coroutine.resume(entry.co)
  restore_callbacks()
  __active_tracer = nil
  entry.tracer.silent = false
  if not ok then
    __mae_steppers[stepper_id] = nil
    error("Lua stepper error: " .. tostring(val))
  end
  if coroutine.status(entry.co) == "dead" then
    __mae_steppers[stepper_id] = nil
  end
  return val
end
