local Create = require("../client/source")

local FirstHash = string.rep("a", 64)
local SecondHash = string.rep("b", 64)
local Packages = { ["@dev/signal"] = { 1, FirstHash } }
local Aliases = { signal = "@dev/signal" }
local Cache = {}
local Downloads, Refreshes, Loads = 0, 0, 0
local Bad = false

local Host = {}

function Host.Read(Key)
	return Cache[Key]
end

function Host.Write(Key, Value)
	Cache[Key] = Value
end

function Host.Get(Url)
	if Url == "https://rpm.test/registry.json" then
		Refreshes += 1
		return "index"
	end
	Downloads += 1
	if Bad then
		return "wrong body"
	end
	if Url == "https://rpm.test/packages/@dev/signal/1" then
		return "first"
	end
	assert(Url == "https://rpm.test/packages/@dev/memo/2")
	return "second"
end

function Host.Decode(Value)
	assert(Value == "index")
	return {
		packages = { ["@dev/signal"] = { 2, SecondHash }, ["@dev/memo"] = { 2, SecondHash } },
		aliases = { memo = "@dev/memo", signal = "@dev/memo" },
	}
end

function Host.Hash(Source)
	return ({ first = FirstHash, second = SecondHash })[Source]
end

function Host.Load(Source)
	Loads += 1
	if Source == "second" then
		return false
	end
	return { Source = Source }
end

local function Start()
	return Create("https://rpm.test", table.clone(Packages), table.clone(Aliases), Host)
end

local Client = Start()
local Signal = Client.require("signal")
assert(Client.require("@dev/signal") == Signal)
assert(Loads == 1 and Downloads == 1 and Refreshes == 0)

assert(Start().require("signal").Source == "first")
assert(Loads == 2 and Downloads == 1)

Cache[FirstHash] = "corrupted"
assert(Start().require("signal").Source == "first")
assert(Downloads == 2 and Cache[FirstHash] == "first")

assert(Client.require("memo") == false)
assert(Client.require("memo") == false)
assert(Client.require("signal") == Signal)
assert(not pcall(Client.require, "missing"))
assert(not pcall(Client.require, "@dev/../bad"))
assert(Loads == 4 and Downloads == 3 and Refreshes == 1)

Cache[FirstHash] = nil
Bad = true
Client = Start()
assert(not pcall(Client.require, "signal"))
assert(not Cache[FirstHash] and Loads == 4)
Bad = false
assert(Client.require("signal").Source == "first")
print("client cache and lookup checks passed")
