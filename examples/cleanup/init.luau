local Cleanup = {}
Cleanup.__index = Cleanup

local Methods = { "Destroy", "Disconnect", "Clean", "Cancel" }

local function FindMethod(Item)
	for _, Name in Methods do
		-- Instances and connections throw when asked for a member they don't have.
		local Ok, Method = pcall(function()
			return Item[Name]
		end)
		if Ok and type(Method) == "function" then
			return Method
		end
	end
	return nil
end

local function StopThread(Thread)
	if coroutine.status(Thread) == "suspended" then
		task.cancel(Thread)
		return
	end

	-- A thread can't cancel itself while it's running, so stop it at its next yield.
	task.defer(function()
		if coroutine.status(Thread) == "suspended" then
			task.cancel(Thread)
		end
	end)
end

function Cleanup.New()
	return setmetatable({ Entries = {}, Closed = false }, Cleanup)
end

-- Every item gets its own thread. One that errors or yields can't hold up the rest.
function Cleanup.Run(Item)
	local Kind = type(Item)
	if Kind == "function" then
		task.spawn(Item)
	elseif Kind == "thread" then
		task.spawn(StopThread, Item)
	else
		local Method = FindMethod(Item)
		assert(Method, "cleanup: can't clean up a " .. typeof(Item))
		task.spawn(Method, Item)
	end
end

function Cleanup:Add(Item, Key)
	local Kind = type(Item)
	assert(
		Kind == "function" or Kind == "thread" or FindMethod(Item),
		"cleanup: can't clean up a " .. typeof(Item)
	)

	if self.Closed then
		Cleanup.Run(Item)
		return Item
	end

	if Key ~= nil then
		self:Remove(Key)
	end
	table.insert(self.Entries, { Item = Item, Key = Key })
	return Item
end

local function Take(self, Target)
	for Index, Entry in self.Entries do
		if Entry.Item == Target or (Entry.Key ~= nil and Entry.Key == Target) then
			table.remove(self.Entries, Index)
			return Entry.Item
		end
	end
	return nil
end

function Cleanup:Remove(Target)
	local Item = Take(self, Target)
	if Item == nil then
		return false
	end
	Cleanup.Run(Item)
	return true
end

function Cleanup:Release(Target)
	return Take(self, Target)
end

function Cleanup:Clean()
	-- Newest first, so changes get undone in the reverse of the order they were made.
	while #self.Entries > 0 do
		Cleanup.Run(table.remove(self.Entries).Item)
	end
end

function Cleanup:Destroy()
	self.Closed = true
	self:Clean()
end

return Cleanup
