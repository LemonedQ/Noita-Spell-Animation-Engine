-- Lua 5.1/LuaJIT compatibility layer for Lua 5.4 (wasmoon)

if unpack == nil then
  unpack = table.unpack
end

if math.pow == nil then
  math.pow = function(a, b)
    return a ^ b
  end
end

if loadstring == nil then
  loadstring = load
end

if bit == nil then
  local function u32(x)
    return (x or 0) & 0xffffffff
  end

  local function i32(x)
    local v = x & 0xffffffff
    if v >= 0x80000000 then
      return v - 0x100000000
    end
    return v
  end

  bit = {
    tobit = function(x)
      return i32(math.floor(x or 0))
    end,
    bnot = function(a)
      return i32(~u32(a))
    end,
    band = function(a, ...)
      local res = u32(a)
      local args = { ... }
      for i = 1, #args do
        res = res & u32(args[i])
      end
      return i32(res)
    end,
    bor = function(a, ...)
      local res = u32(a)
      local args = { ... }
      for i = 1, #args do
        res = res | u32(args[i])
      end
      return i32(res)
    end,
    bxor = function(a, ...)
      local res = u32(a)
      local args = { ... }
      for i = 1, #args do
        res = res ~ u32(args[i])
      end
      return i32(res)
    end,
    lshift = function(a, n)
      return i32(u32(a) << (n & 31))
    end,
    rshift = function(a, n)
      return i32(u32(a) >> (n & 31))
    end,
    arshift = function(a, n)
      local shift = n & 31
      local v = i32(a)
      if v < 0 and shift > 0 then
        local fill = ((1 << shift) - 1) << (32 - shift)
        return i32((u32(v) >> shift) | fill)
      end
      return i32(u32(v) >> shift)
    end,
  }
end

-- Deterministic PRNG compatible with Noita's SetRandomSeed / Random
local __rng_state = 123456789

function __mae_get_rng_state()
  return __rng_state
end

function __mae_set_rng_state(s)
  __rng_state = tonumber(s) or 123456789
end

function SetRandomSeed(x, y)
  local sx = math.floor((tonumber(x) or 0) * 1000)
  local sy = math.floor((tonumber(y) or 0) * 1000)
  local seed = ((sx * 73856093) ~ (sy * 19349663) ~ 0x9e3779b9) & 0xffffffff
  if seed == 0 then
    seed = 0x6d2b79f5
  end
  __rng_state = seed
end

local function next_u32()
  local s = (__rng_state + 0x6d2b79f5) & 0xffffffff
  __rng_state = s
  local t = ((s ~ (s >> 15)) * (1 | s)) & 0xffffffff
  t = (t + (((t ~ (t >> 7)) * (61 | t)) & 0xffffffff)) ~ t
  return (t ~ (t >> 14)) & 0xffffffff
end

function Random(a, b)
  local r = next_u32() / 4294967296.0
  if a == nil and b == nil then
    return r
  elseif b == nil then
    local hi = math.floor(tonumber(a) or 1)
    if hi < 1 then return 0 end
    return math.floor(r * hi) + 1
  else
    local lo = math.floor(tonumber(a) or 0)
    local hi = math.floor(tonumber(b) or lo)
    if hi < lo then
      lo, hi = hi, lo
    end
    return math.floor(r * (hi - lo + 1)) + lo
  end
end

function ProceduralRandom(x, y, a, b)
  SetRandomSeed(x, y)
  return Random(a, b)
end

function ProceduralRandomf(x, y, a, b)
  SetRandomSeed(x, y)
  local r = next_u32() / 4294967296.0
  if a == nil then return r end
  local lo = tonumber(a) or 0
  local hi = tonumber(b) or 1
  return lo + r * (hi - lo)
end
