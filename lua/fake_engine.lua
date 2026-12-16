-- Noita C++ Engine API stubs & virtual filesystem for headless gun.lua simulation

local __loaded_once = {}
local __lua_appends = {}
local __globals = {}
local __frame_num = 0
local __entity_id_counter = 1000

local __default_player = {
  id = 1,
  name = "player",
  tags = "player_unit,",
  components = {
    {
      type_name = "DamageModelComponent",
      tags = "",
      hp = 4,
      max_hp = 4,
      damage_multipliers = {
        curse = 1,
        drill = 1,
        electricity = 1,
        explosion = 0.35,
        fire = 1,
        healing = 1,
        ice = 1,
        melee = 1,
        overeating = 1,
        physics_hit = 1,
        poison = 1,
        projectile = 1,
        radioactive = 1,
        slice = 1,
      },
      n_stainless = 0,
      ambrosia = false,
    },
    {
      type_name = "WalletComponent",
      tags = "",
      mHasReachedInf = 0,
      mMoneyPrevFrame = 0,
      money = 0,
      money_spent = 0,
    },
    {
      type_name = "Inventory2Component",
      tags = "",
      mActiveItem = 0,
    },
  },
  children = {
    {
      id = 2,
      name = "inventory_quick",
      tags = "",
      components = {},
      children = {
        {
          id = 3,
          name = "wand",
          tags = "wand,",
          components = {},
          children = {},
        },
      },
    },
  },
}

local __entities = { __default_player }
local __n_entities_with_tag = {
  homing_target = 0,
  projectile = 0,
  black_hole_giga = 0,
}

function __mae_reset_env_state(env)
  __globals = {}
  __frame_num = tonumber(env and env.frameNumber) or 0
  if env and env.everyOtherState ~= nil then
    __globals["GUN_ACTION_IF_HALF_STATUS"] = env.everyOtherState and "1" or "0"
  else
    __globals["GUN_ACTION_IF_HALF_STATUS"] = "0"
  end

  local zeta_list = {}
  if env and env.zetaOptions then
    for _, action_id in ipairs(env.zetaOptions) do
      __entity_id_counter = __entity_id_counter + 1
      table.insert(zeta_list, {
        id = __entity_id_counter,
        name = "",
        tags = "",
        components = {
          { type_name = "ItemActionComponent", tags = "", action_id = action_id },
        },
        children = {},
      })
    end
  end

  local dmg_mults = {
    curse = 1,
    drill = 1,
    electricity = 1,
    explosion = 0.35,
    fire = 1,
    healing = 1,
    ice = 1,
    melee = 1,
    overeating = 1,
    physics_hit = 1,
    poison = 1,
    projectile = 1,
    radioactive = 1,
    slice = 1,
  }
  if env and env.damageMultipliers then
    for k, v in pairs(env.damageMultipliers) do
      dmg_mults[k] = v
    end
  end

  __default_player.components[1].hp = tonumber(env and env.hp) or 4
  __default_player.components[1].max_hp = tonumber(env and env.maxHp) or 4
  __default_player.components[1].damage_multipliers = dmg_mults
  __default_player.components[1].n_stainless = tonumber(env and env.nStainless) or 0
  __default_player.components[1].ambrosia = (env and env.ambrosia) == true

  local money = tonumber(env and env.money) or 0
  __default_player.components[2].money = money
  __default_player.components[2].mMoneyPrevFrame = money
  __default_player.components[2].money_spent = 0

  __default_player.children[1].children[1].children = zeta_list

  __n_entities_with_tag = {
    homing_target = tonumber(env and env.nEnemies) or 0,
    projectile = tonumber(env and env.nProjectiles) or 0,
    black_hole_giga = tonumber(env and env.nOmegaBlackHoles) or 0,
  }
end

function __mae_get_env_state()
  return {
    everyOtherState = __globals["GUN_ACTION_IF_HALF_STATUS"] == "1",
    frameNumber = __frame_num,
    hp = __default_player.components[1].hp,
    money = __default_player.components[2].money,
  }
end

function __mae_restore_env_state(s)
  if not s then return end
  __globals["GUN_ACTION_IF_HALF_STATUS"] = s.everyOtherState and "1" or "0"
  __frame_num = tonumber(s.frameNumber) or 0
  __default_player.components[1].hp = tonumber(s.hp) or 4
  __default_player.components[2].money = tonumber(s.money) or 0
end

function ModLuaFileAppend(target_file, append_file)
  local key = tostring(target_file):gsub("\\", "/")
  if __lua_appends[key] == nil then
    __lua_appends[key] = {}
  end
  table.insert(__lua_appends[key], tostring(append_file))
end

function dofile(virtual_path)
  local norm = tostring(virtual_path):gsub("\\", "/")
  local content = __mae_read_file(norm)
  if content == nil then
    error("NoitaMAE virtual dofile failed: file not found: " .. norm)
  end
  local chunk, err = load(content, "@" .. norm)
  if chunk == nil then
    error("NoitaMAE Lua compile error in " .. norm .. ": " .. tostring(err))
  end
  local res = chunk()
  if __lua_appends[norm] ~= nil then
    for _, append_path in ipairs(__lua_appends[norm]) do
      dofile(append_path)
    end
  end
  return res
end

function dofile_once(virtual_path)
  local norm = tostring(virtual_path):gsub("\\", "/")
  if __loaded_once[norm] then
    return __loaded_once[norm]
  end
  local res = dofile(norm)
  __loaded_once[norm] = res ~= nil and res or true
  return res
end

-- Noita global & engine API stubs
function GlobalsGetValue(key, default_val)
  local v = __globals[key]
  if v == nil then
    return default_val
  end
  return v
end

function GlobalsSetValue(key, value)
  __globals[key] = tostring(value)
end

function GameGetFrameNum()
  return __frame_num
end

function __mae_advance_frame(delta)
  __frame_num = __frame_num + (tonumber(delta) or 0)
end

function GamePrint(...) end
function print_error(...) end
function ModSettingGet(...) return nil end
function ModSettingSet(...) end
function HasFlagPersistent(...) return false end
function AddFlagPersistent(...) end

function RegisterGunAction(...) end
function RegisterGun(...) end
function RegisterGunShotEffects(...) end
function ConfigGunActionInfo_PassToGame(...) end
function ConfigGunShotEffects_PassToGame(...) end
function Reflection_RegisterProjectile(...) end
function BeginProjectile(...) end
function EndProjectile(...) end
function BeginTriggerTimer(...) end
function BeginTriggerHitWorld(...) end
function BeginTriggerDeath(...) end
function EndTrigger(...) end
function SetProjectileConfigs(...) end
function StartReload(...) end
function OnNotEnoughManaForAction(...) end
function ActionUsed(...) end
function ActionUsesRemainingChanged(...) return true end
function OnActionPlayed(...) end
function BaabInstruction(...) end
function LogAction(...) end
function CreateItemActionEntity(...) return 0 end

function GetUpdatedEntityID()
  return __default_player
end

function EntityGetWithTag(tag)
  local matches = {}
  local needle = "," .. tostring(tag) .. ","
  for _, e in ipairs(__entities) do
    if string.find("," .. (e.tags or ""), needle, 1, true) then
      table.insert(matches, e)
    end
  end
  local n_matches = __n_entities_with_tag[tag] or 0
  for i = #matches + 1, n_matches do
    matches[i] = 0
  end
  return matches
end

function EntityGetInRadiusWithTag(x, y, r, tag)
  return EntityGetWithTag(tag)
end

function EntityGetComponent(entity_id, component_type_name, tag)
  local result = {}
  if entity_id and type(entity_id) == "table" and entity_id.components then
    for _, comp in ipairs(entity_id.components) do
      if comp.type_name == component_type_name and (tag == nil or string.find("," .. (comp.tags or ""), "," .. tag .. ",", 1, true)) then
        table.insert(result, comp)
      end
    end
  end
  return result
end

function EntityGetFirstComponent(entity_id, component_type_name, tag)
  if entity_id and type(entity_id) == "table" and entity_id.components then
    for _, comp in ipairs(entity_id.components) do
      if comp.type_name == component_type_name and (tag == nil or string.find("," .. (comp.tags or ""), "," .. tag .. ",", 1, true)) then
        return comp
      end
    end
  end
  return nil
end

EntityGetFirstComponentIncludingDisabled = EntityGetFirstComponent

function EntityInflictDamage(entity, amount, damage_type)
  local comp = EntityGetFirstComponent(entity, "DamageModelComponent")
  if comp ~= nil and not comp.ambrosia then
    local dtype = string.lower(string.sub(tostring(damage_type or ""), 8))
    local mult = (comp.damage_multipliers and comp.damage_multipliers[dtype]) or 1
    comp.hp = comp.hp - amount * mult * math.pow(0.5, comp.n_stainless or 0)
  end
end

function EntityGetTransform()
  return 0, 0, 0, 1, 1
end

function EntityLoad() return 0 end

function EntityGetAllChildren(entity_id)
  if entity_id and type(entity_id) == "table" then
    return entity_id.children
  end
  return nil
end

function EntityGetName(entity_id)
  if entity_id and type(entity_id) == "table" then
    return entity_id.name
  end
  return ""
end

function EntityHasTag(entity_id, tag)
  if entity_id and type(entity_id) == "table" then
    return string.find("," .. (entity_id.tags or ""), "," .. tostring(tag) .. ",", 1, true) ~= nil
  end
  return false
end

function ComponentGetValue2(component_id, variable_name)
  if component_id and type(component_id) == "table" then
    return component_id[variable_name]
  end
  return nil
end

function ComponentSetValue2(component_id, variable_name, value)
  if component_id and type(component_id) == "table" then
    component_id[variable_name] = value
  end
end

function ComponentGetValue(component_id, variable_name)
  return ComponentGetValue2(component_id, variable_name)
end

function ComponentSetValue(component_id, variable_name, value)
  ComponentSetValue2(component_id, variable_name, value)
end

function ComponentGetIsEnabled() return true end
function ComponentObjectGetValue() return nil end
function ComponentObjectSetValue() end
function EntityAddChild() end
function EntitySetComponentsWithTagEnabled() end
function GetGameEffectLoadTo() return 0 end
