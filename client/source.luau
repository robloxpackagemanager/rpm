local function WorkspaceHost()
	local Host = {}

	local function Path(Hash)
		return "rpm/" .. Hash .. ".luau"
	end

	function Host.Read(Hash)
		local File = Path(Hash)
		if isfile(File) then
			return readfile(File)
		end
		return nil
	end

	function Host.Write(Hash, Source)
		if not isfolder("rpm") then
			makefolder("rpm")
		end
		writefile(Path(Hash), Source)
	end

	function Host.Get(Url)
		return game:HttpGet(Url)
	end

	function Host.Hash(Source)
		assert(crypt and crypt.hash, "rpm: this runtime needs SHA-256 support")
		return string.lower(crypt.hash(Source, "sha256"))
	end

	function Host.Decode(Body)
		return game:GetService("HttpService"):JSONDecode(Body)
	end

	function Host.Load(Source, Name)
		local Module, Message = loadstring(Source, "=" .. Name)
		assert(Module, Message)

		-- Libraries get their own globals. The cache and network stay with RPM.
		setfenv(Module, {
			assert = assert,
			buffer = table.clone(buffer),
			coroutine = table.clone(coroutine),
			error = error,
			getmetatable = getmetatable,
			math = table.clone(math),
			next = next,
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
		})
		return Module()
	end

	Host.Wait = task and task.wait
	return Host
end

local function ValidName(Name)
	if type(Name) ~= "string" or #Name > 89 then
		return false
	end

	local Scope, Short = Name:match("^@([a-z0-9%-]+)/([a-z][a-z0-9_%-]*)$")
	if Scope then
		return #Scope <= 39 and #Short <= 48 and not Scope:match("^%-") and not Scope:match("%-$")
	end

	return #Name <= 48 and Name:match("^[a-z][a-z0-9_%-]*$") ~= nil
end

local function ValidEntry(Entry)
	return type(Entry) == "table"
		and type(Entry[1]) == "number"
		and Entry[1] > 0
		and Entry[1] < 2 ^ 53
		and Entry[1] % 1 == 0
		and type(Entry[2]) == "string"
		and #Entry[2] == 64
		and Entry[2]:match("^[a-f0-9]+$") ~= nil
end

return function(Origin, Packages, Aliases, Host)
	Host = Host or WorkspaceHost()
	local rpm = {}
	local Loaded = {}
	local Pending = {}
	local Refreshed = false

	local function Once(Key, Run, ...)
		local Request = Pending[Key]
		if Request then
			assert(Request.Thread ~= coroutine.running(), "rpm: circular import of " .. Key)
			assert(Host.Wait, "rpm: already loading " .. Key)
			repeat
				Host.Wait()
			until Request.Done
		else
			Request = { Thread = coroutine.running() }
			Pending[Key] = Request
			local Ok, Value = pcall(Run, ...)
			if Ok then
				Request.Value = Value
			else
				Request.Failure = tostring(Value)
			end
			Request.Done = true
			Pending[Key] = nil
		end

		if Request.Failure then
			error(Request.Failure, 2)
		end
		return Request.Value
	end

	local function Refresh()
		local Index = Host.Decode(Host.Get(Origin .. "/registry.json"))

		-- A lookup can discover new names without changing a running session's revisions.
		for Name, Entry in Index.packages do
			if not Packages[Name] and ValidName(Name) and Name:sub(1, 1) == "@" and ValidEntry(Entry) then
				Packages[Name] = Entry
			end
		end

		for Alias, Name in Index.aliases do
			if not Aliases[Alias] and ValidName(Alias) and Alias:sub(1, 1) ~= "@" and Packages[Name] then
				Aliases[Alias] = Name
			end
		end

		Refreshed = true
	end

	local function Resolve(Name)
		assert(ValidName(Name), "rpm: use a package name or @owner/name")

		local Target = Aliases[Name] or Name
		if not Packages[Target] and not Refreshed then
			Once("registry", Refresh)
			Target = Aliases[Name] or Name
		end

		local Entry = Packages[Target]
		assert(ValidEntry(Entry), "rpm: unknown package " .. Name)
		return Target, Entry[1], Entry[2]
	end

	local function Fetch(Name, Revision, Hash)
		local Ok, Cached = pcall(Host.Read, Hash)
		if Ok and type(Cached) == "string" and Host.Hash(Cached) == Hash then
			return Cached
		end

		local Source = Host.Get(Origin .. "/packages/" .. Name .. "/" .. Revision)
		assert(Host.Hash(Source) == Hash, "rpm: checksum mismatch for " .. Name)

		-- A read-only workspace can still load a verified download.
		pcall(Host.Write, Hash, Source)
		return Source
	end

	local function Load(Target, Revision, Hash)
		local Source = Fetch(Target, Revision, Hash)
		local Value = Host.Load(Source, Target)
		assert(Value ~= nil, "rpm: " .. Target .. " did not return a value")
		Loaded[Target] = Value
		return Value
	end

	function rpm.require(Name)
		local Target, Revision, Hash = Resolve(Name)
		if Loaded[Target] ~= nil then
			return Loaded[Target]
		end
		return Once(Target, Load, Target, Revision, Hash)
	end

	return table.freeze(rpm)
end
