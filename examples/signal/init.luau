local Signal = {}
Signal.__index = Signal

local Connection = {}
Connection.__index = Connection

function Connection:Disconnect()
	if not self.Connected then
		return
	end
	self.Connected = false

	local Listeners = self.Signal.Listeners
	local Index = table.find(Listeners, self)
	if Index then
		table.remove(Listeners, Index)
	end
end

function Signal.New()
	return setmetatable({ Listeners = {} }, Signal)
end

function Signal:Connect(Callback)
	assert(type(Callback) == "function", "signal: expected a function")
	local Listener = setmetatable({ Signal = self, Callback = Callback, Connected = true }, Connection)
	table.insert(self.Listeners, Listener)
	return Listener
end

function Signal:Once(Callback)
	assert(type(Callback) == "function", "signal: expected a function")
	local Listener
	Listener = self:Connect(function(...)
		Listener:Disconnect()
		Callback(...)
	end)
	return Listener
end

function Signal:Wait()
	local Thread = coroutine.running()
	self:Once(function(...)
		-- The waiting thread may have been cancelled in the meantime.
		if coroutine.status(Thread) == "suspended" then
			task.spawn(Thread, ...)
		end
	end)
	return coroutine.yield()
end

function Signal:Fire(...)
	for _, Listener in table.clone(self.Listeners) do
		if Listener.Connected then
			task.spawn(Listener.Callback, ...)
		end
	end
end

function Signal:DisconnectAll()
	for _, Listener in table.clone(self.Listeners) do
		Listener:Disconnect()
	end
end

Signal.Destroy = Signal.DisconnectAll

return Signal
