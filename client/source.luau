local function validName(name)
	if type(name) ~= "string" or #name > 89 then
		return false
	end

	local scope, short = name:match("^@([a-z0-9%-]+)/([a-z][a-z0-9_%-]*)$")
	if scope then
		return #scope <= 39 and #short <= 48
	end

	return #name <= 48 and name:match("^[a-z][a-z0-9_%-]*$") ~= nil
end

local function validEntry(entry)
	return type(entry) == "table"
		and type(entry[1]) == "number"
		and entry[1] > 0
		and entry[1] < 2 ^ 53
		and entry[1] % 1 == 0
		and type(entry[2]) == "string"
		and #entry[2] == 64
		and entry[2]:match("^[a-f0-9]+$") ~= nil
end

return function(origin, packages, aliases, host)
	local rpm = {}
	local loaded = {}
	local pending = {}
	local refreshed = false

	local function refresh()
		local index = host.decode(host.get(origin .. "/registry.json"))

		-- A lookup can discover new names without changing a running session's revisions.
		for name, entry in pairs(index.packages) do
			if not packages[name] and validName(name) and name:sub(1, 1) == "@" and validEntry(entry) then
				packages[name] = entry
			end
		end

		for alias, name in pairs(index.aliases) do
			if not aliases[alias] and validName(alias) and alias:sub(1, 1) ~= "@" and packages[name] then
				aliases[alias] = name
			end
		end

		refreshed = true
	end

	local function resolve(name)
		assert(validName(name), "rpm: use a package name or @owner/name")

		local target = aliases[name] or name
		if not packages[target] and not refreshed then
			refresh()
			target = aliases[name] or name
		end

		local entry = packages[target]
		assert(validEntry(entry), "rpm: unknown package " .. name)
		return target, entry[1], entry[2]
	end

	local function fetch(name, revision, hash)
		local ok, cached = pcall(host.read, hash)
		if ok and type(cached) == "string" and host.hash(cached) == hash then
			return cached
		end

		local source = host.get(origin .. "/packages/" .. name .. "/" .. revision)
		assert(host.hash(source) == hash, "rpm: checksum mismatch for " .. name)

		-- A read-only workspace can still load a verified download.
		pcall(host.write, hash, source)
		return source
	end

	function rpm.require(name)
		local target, revision, hash = resolve(name)
		if loaded[target] ~= nil then
			return loaded[target]
		end

		local request = pending[target]
		if request then
			assert(request.thread ~= coroutine.running(), "rpm: circular import of " .. target)
			assert(host.wait, "rpm: already loading " .. target)
			repeat
				host.wait()
			until request.done

			if request.failed then
				error(request.failed, 2)
			end
			return loaded[target]
		end

		request = { thread = coroutine.running() }
		pending[target] = request

		local ok, result = pcall(function()
			local source = fetch(target, revision, hash)
			local value = host.load(source, target)
			assert(value ~= nil, "rpm: " .. target .. " did not return a value")
			return value
		end)

		pending[target] = nil
		request.done = true
		if not ok then
			request.failed = tostring(result)
			error(request.failed, 2)
		end

		loaded[target] = result
		return result
	end

	return table.freeze(rpm)
end
