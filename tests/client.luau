local new = require("../client/source")

local a = string.rep("a", 64)
local b = string.rep("b", 64)
local packages = { ["@dev/signal"] = { 1, a } }
local aliases = { signal = "@dev/signal" }
local cache = {}
local downloads, refreshes, loads = 0, 0, 0
local bad = false

local host = {}

function host.read(key)
	return cache[key]
end

function host.write(key, value)
	cache[key] = value
end

function host.get(url)
	if url == "https://rpm.test/registry.json" then
		refreshes += 1
		return "index"
	end
	downloads += 1
	if bad then
		return "wrong body"
	end
	if url == "https://rpm.test/packages/@dev/signal/1" then
		return "first"
	end
	assert(url == "https://rpm.test/packages/@dev/memo/2")
	return "second"
end

function host.decode(value)
	assert(value == "index")
	return {
		packages = { ["@dev/signal"] = { 2, b }, ["@dev/memo"] = { 2, b } },
		aliases = { memo = "@dev/memo", signal = "@dev/memo" },
	}
end

function host.hash(source)
	return ({ first = a, second = b })[source]
end

function host.load(source)
	loads += 1
	if source == "second" then
		return false
	end
	return { source = source }
end

local function start()
	return new("https://rpm.test", table.clone(packages), table.clone(aliases), host)
end

local client = start()
local signal = client.require("signal")
assert(client.require("@dev/signal") == signal)
assert(loads == 1 and downloads == 1 and refreshes == 0)

assert(start().require("signal").source == "first")
assert(loads == 2 and downloads == 1)

cache[a] = "corrupted"
assert(start().require("signal").source == "first")
assert(downloads == 2 and cache[a] == "first")

assert(client.require("memo") == false)
assert(client.require("memo") == false)
assert(client.require("signal") == signal)
assert(not pcall(client.require, "missing"))
assert(not pcall(client.require, "@dev/../bad"))
assert(loads == 4 and downloads == 3 and refreshes == 1)

cache[a] = nil
bad = true
client = start()
assert(not pcall(client.require, "signal"))
assert(not cache[a] and loads == 4)
bad = false
assert(client.require("signal").source == "first")
print("client cache and lookup checks passed")
