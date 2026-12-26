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

local Workspace = {
	game = Game,
	task = Task,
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
print("workspace cache verified")
