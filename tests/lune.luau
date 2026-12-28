local Fs = require("@lune/fs")
local Luau = require("@lune/luau")
local Net = require("@lune/net")
local Process = require("@lune/process")
local Serde = require("@lune/serde")
local Task = require("@lune/task")

local Origin = Process.args[1]
local Hits = 0
local Game = {}

function Game:HttpGet(Url)
	assert(Url:sub(1, #Origin + 1) == Origin .. "/")
	Hits += 1
	local Response = Net.request(Url)
	assert(Response.ok, "request failed for " .. Url)
	return Response.body
end

function Game:GetService(Name)
	assert(Name == "HttpService")
	return {
		JSONDecode = function(_, Body)
			return Serde.decode("json", Body)
		end,
	}
end

-- Lune exits with an error when a spawned thread fails. Record those instead, so tests can check them.
local Errors = {}
local Scheduler = table.clone(Task)
function Scheduler.spawn(Target, ...)
	if type(Target) == "thread" then
		return Task.spawn(Target, ...)
	end
	return Task.spawn(function(...)
		local Ok, Message = pcall(Target, ...)
		if not Ok then
			table.insert(Errors, tostring(Message))
		end
	end, ...)
end

local Workspace = {
	game = Game,
	task = Scheduler,
	Vector3 = "Vector3",
	workspace = {},
	Instance = {},
	isfile = Fs.isFile,
	readfile = Fs.readFile,
	writefile = Fs.writeFile,
	isfolder = Fs.isDir,
	makefolder = Fs.writeDir,
	crypt = {
		hash = function(Data, Algorithm)
			return Serde.hash(Algorithm, Data)
		end,
	},
}

local Source = Game:HttpGet(Origin .. "/rpm.luau")
assert(not Source:find("@lune/", 1, true))

local function Start()
	return Luau.load(Source, { environment = Workspace })()
end

local rpm = Start()
local Concurrent = rpm.require("concurrency")
assert(Hits == 2)
assert(rpm.require("@local/concurrency") == Concurrent and Hits == 2)

local Results = Concurrent.Run({
	function()
		coroutine.yield()
		return 21
	end,
	function()
		return 42
	end,
})
assert(Results[1] == 21 and Results[2] == 42)
assert(Fs.isDir("rpm"))

local Again = Start()
assert(Again.require("concurrency").Run and Hits == 2)
local Files = Fs.readDir("rpm")
assert(#Files == 1)
Fs.writeFile("rpm/" .. Files[1], "return false")
assert(Start().require("concurrency").Run and Hits == 3)

assert(not pcall(rpm.require, "missing") and Hits == 4)
assert(not pcall(rpm.require, "still-missing") and Hits == 4)
local Greeting = rpm.require("@robloxpackagemanager/greeting")
assert(Greeting("Ada") == "Hello, Ada")
assert(rpm.require("@local/globals") == true)
assert(Hits == 6)

-- job brings in cleanup and signal by itself
local JobModule = rpm.require("job")
assert(Hits == 9)
assert(rpm.require("signal") and rpm.require("cleanup") and Hits == 9)
require("./packages")(rpm, JobModule, Errors)
print("workspace cache verified")
