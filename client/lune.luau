local fs = require("@lune/fs")
local luau = require("@lune/luau")
local net = require("@lune/net")
local serde = require("@lune/serde")
local task = require("@lune/task")

local host = {}

local function path(hash)
	return "rpm/" .. hash .. ".luau"
end

function host.read(hash)
	local file = path(hash)
	if fs.isFile(file) then
		return fs.readFile(file)
	end
	return nil
end

function host.write(hash, source)
	if not fs.isDir("rpm") then
		fs.writeDir("rpm")
	end
	fs.writeFile(path(hash), source)
end

function host.get(url)
	local response = net.request(url)
	assert(response.ok, "rpm: request failed (" .. response.statusCode .. ")")
	return response.body
end

function host.hash(source)
	return serde.hash("sha256", source)
end

function host.decode(body)
	return serde.decode("json", body)
end

function host.load(source, name)
	local environment = {
		assert = assert,
		buffer = table.clone(buffer),
		coroutine = table.clone(coroutine),
		error = error,
		getmetatable = getmetatable,
		ipairs = ipairs,
		math = table.clone(math),
		next = next,
		pairs = pairs,
		pcall = pcall,
		rawequal = rawequal,
		rawget = rawget,
		rawlen = rawlen,
		rawset = rawset,
		select = select,
		setmetatable = setmetatable,
		string = table.clone(string),
		table = table.clone(table),
		tonumber = tonumber,
		tostring = tostring,
		type = type,
		typeof = typeof,
		unpack = unpack,
		utf8 = table.clone(utf8),
		xpcall = xpcall,
	}

	local module = luau.load(source, {
		debugName = name,
		environment = environment,
		injectGlobals = false,
	})
	return module()
end

host.wait = task.wait

return host
