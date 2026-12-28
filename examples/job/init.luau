local Cleanup = rpm.require("cleanup")
local Signal = rpm.require("signal")

local Job = {}
Job.__index = Job

local Manager = {}
Manager.__index = Manager

local function End(self, Status, Value)
	if not self.Active then
		return
	end
	self.Active = false
	self.Status = Status
	self.Value = Value

	local Running = self.Manager.Running
	table.remove(Running, table.find(Running, self))

	-- Stop the loop before undoing its work, or it could redo it.
	if Status == "Cancelled" and self.Thread then
		Cleanup.Run(self.Thread)
	end
	self.Scope:Destroy()
	self.Ended:Fire(Status, Value)
	self.Ended:DisconnectAll()
end

function Job:Add(Item, Key)
	return self.Scope:Add(Item, Key)
end

function Job:Remove(Target)
	return self.Scope:Remove(Target)
end

function Job:Cancel(Reason)
	End(self, "Cancelled", Reason)
end

function Job:Wait()
	if self.Active then
		return self.Ended:Wait()
	end
	return self.Status, self.Value
end

local function Overlaps(First, Second)
	if First.Name == Second.Name then
		return true
	end
	for _, Tag in First.Tags do
		if table.find(Second.Tags, Tag) then
			return true
		end
	end
	return false
end

function Manager:Start(Options, Body, ...)
	assert(type(Options) == "table" and type(Options.Name) == "string", "job: Name must be a string")
	assert(Body == nil or type(Body) == "function", "job: expected a function")

	local New = setmetatable({
		Name = Options.Name,
		Tags = table.clone(Options.Tags or {}),
		Priority = Options.Priority or 0,
		Shared = Options.Shared == true,
		Protected = Options.Protected == true,
		Active = true,
		Status = "Running",
		Value = nil,
		Thread = nil,
		Ended = Signal.New(),
		Scope = Cleanup.New(),
		Manager = self,
	}, Job)

	-- Find every conflict first. A blocked job must not cancel anything on its way out.
	local Replaced = {}
	for _, Other in self.Running do
		local Beside = New.Shared and New.Priority == Other.Priority
		if Overlaps(New, Other) and not Beside then
			if Other.Protected or Other.Priority > New.Priority then
				return nil, Other
			end
			table.insert(Replaced, Other)
		end
	end

	table.insert(self.Running, New)
	for _, Other in Replaced do
		Other:Cancel("Replaced by " .. New.Name)
	end

	-- Cleaning up the old jobs may have started something that replaced this one.
	if Body and New.Active then
		task.spawn(function(...)
			New.Thread = coroutine.running()
			local Ok, Value = pcall(Body, New, ...)
			if Ok then
				End(New, "Finished", Value)
			elseif New.Active then
				End(New, "Failed", Value)
				error("job: " .. New.Name .. " failed: " .. tostring(Value), 0)
			end
		end, ...)
	end
	return New
end

function Manager:Find(Name)
	for _, Running in self.Running do
		if Running.Name == Name then
			return Running
		end
	end
	return nil
end

function Manager:Cancel(Name, Reason)
	local Found = false
	for _, Running in table.clone(self.Running) do
		if Running.Name == Name then
			Found = true
			Running:Cancel(Reason)
		end
	end
	return Found
end

function Manager:CancelAll(Reason)
	for _, Running in table.clone(self.Running) do
		Running:Cancel(Reason)
	end
end

function Job.New()
	return setmetatable({ Running = {} }, Manager)
end

return Job
