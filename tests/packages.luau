local Task = require("@lune/task")

return function(rpm, Job, Errors)
	local Class = rpm.require("class")
	local Cleanup = rpm.require("cleanup")
	local Signal = rpm.require("signal")

	local function TakeError(Text)
		local Message = table.remove(Errors, 1)
		assert(Message and Message:find(Text, 1, true), "expected an error with " .. Text)
	end

	-- class
	local Animal = Class("Animal")
	function Animal:Init(Name)
		self.Name = Name
	end
	function Animal:Speak()
		return self.Name .. " makes a noise"
	end
	local Dog = Class("Dog", Animal)
	function Dog:Init(Name, Breed)
		Dog.Super.Init(self, Name)
		self.Breed = Breed
	end
	function Dog:Speak()
		return Animal.Speak(self) .. ": woof"
	end
	local Puppy = Class("Puppy", Dog)
	-- added after the subclasses exist
	function Animal.__eq(First, Second)
		return First.Name == Second.Name
	end

	local Rex = Puppy.New("Rex", "Corgi")
	assert(Rex.Name == "Rex" and Rex.Breed == "Corgi")
	assert(Rex:Speak() == "Rex makes a noise: woof")
	assert(Rex:Is(Puppy) and Rex:Is(Dog) and Rex:Is(Animal))
	assert(not Animal.New("Cat"):Is(Dog) and not Rex:Is(Class("Animal")))
	assert(Rex == Puppy.New("Rex", "Pug") and Rex ~= Puppy.New("Max", "Corgi"))
	assert(tostring(Rex) == "Puppy" and Animal.Super == nil)
	assert(Class("Empty").New().Name == nil)

	-- cleanup
	local Log = {}
	local function Note(Text)
		return function()
			table.insert(Log, Text)
		end
	end
	local function TakeLog()
		local Text = table.concat(Log, " ")
		table.clear(Log)
		return Text
	end

	local Scope = Cleanup.New()
	Scope:Add(Note("first"))
	Scope:Add(function()
		error("bad cleaner")
	end)
	Scope:Add(function()
		Task.wait(0.05)
		Note("slow")()
	end)
	local Object = Scope:Add({ Destroy = Note("object") })
	Scope:Add(Note("old"), "Slot")
	Scope:Add(Note("new"), "Slot")
	assert(TakeLog() == "old")
	assert(Scope:Remove(Object) and not Scope:Remove(Object))
	assert(TakeLog() == "object")
	local Kept = Scope:Add(Note("kept"))
	assert(Scope:Release(Kept) == Kept)
	Scope:Clean()
	assert(TakeLog() == "new first")
	TakeError("bad cleaner")
	Task.wait(0.1)
	assert(TakeLog() == "slow")
	Scope:Add(Note("reused"))
	Scope:Destroy()
	Scope:Add(Note("late"))
	assert(TakeLog() == "reused late")
	assert(not pcall(Scope.Add, Scope, 5) and not pcall(Scope.Add, Scope, {}))

	local Sleeping = Cleanup.New()
	Sleeping:Add(Task.spawn(function()
		Task.wait(0.05)
		Note("woke")()
	end))
	Sleeping:Clean()
	Task.wait(0.1)
	assert(TakeLog() == "")

	-- signal
	local Changed = Signal.New()
	local Second
	Changed:Connect(function(Value)
		Note("a" .. Value)()
		Second:Disconnect()
		error("bad listener")
	end)
	Second = Changed:Connect(Note("skipped"))
	Changed:Connect(function(Value)
		Note("c" .. Value)()
	end)
	Changed:Once(function(Value)
		Note("once" .. Value)()
		Changed:Fire(2)
	end)
	Changed:Fire(1)
	assert(TakeLog() == "a1 c1 once1 a2 c2")
	TakeError("bad listener")
	TakeError("bad listener")
	Changed:DisconnectAll()
	Changed:Fire(3)
	assert(TakeLog() == "" and not Second.Connected)

	Task.spawn(function()
		local First, Middle, Last = Changed:Wait()
		assert(First == 1 and Middle == nil and Last == 3)
		Note("waited")()
	end)
	local Abandoned = Task.spawn(function()
		Changed:Wait()
		Note("abandoned")()
	end)
	Task.cancel(Abandoned)
	Changed:Fire(1, nil, 3)
	assert(TakeLog() == "waited")

	-- job
	local Jobs = Job.New()
	local function Loop(Name)
		return function(Self)
			Self:Add(Note("undo-" .. Name))
			while true do
				Task.wait()
			end
		end
	end

	local Follow = Jobs:Start({ Name = "Follow", Tags = { "Movement" } }, Loop("follow"))
	assert(Follow.Active and Jobs:Find("Follow") == Follow)
	local EndedWith
	Follow.Ended:Connect(function(...)
		EndedWith = { ... }
	end)

	local Orbit = Jobs:Start({ Name = "Orbit", Tags = { "Movement", "Camera" } }, function(Self, Radius)
		assert(TakeLog() == "undo-follow", "the old job must be undone first")
		assert(Radius == 5)
		Loop("orbit")(Self)
	end, 5)
	assert(not Follow.Active and EndedWith[1] == "Cancelled" and EndedWith[2] == "Replaced by Orbit")
	assert(select(2, Follow:Wait()) == "Replaced by Orbit")

	-- different tags run together, and shared jobs run beside equals
	local Esp = Jobs:Start({ Name = "Esp", Tags = { "Esp" } })
	local Goto = Jobs:Start({ Name = "Goto", Tags = { "Movement" }, Shared = true }, function()
		return "there"
	end)
	assert(Goto.Status == "Finished" and Goto.Value == "there" and Orbit.Active and Esp.Active)
	assert(select(2, Goto:Wait()) == "there")

	-- a blocked job leaves everything alone, including jobs it could have replaced
	local Guard = Jobs:Start({ Name = "Guard", Tags = { "Void" }, Priority = 2 })
	local Blocked, Blocker = Jobs:Start({ Name = "Launch", Tags = { "Movement", "Void" } }, Loop("launch"))
	assert(Blocked == nil and Blocker == Guard and Orbit.Active)
	local Locked = Jobs:Start({ Name = "Locked", Protected = true })
	assert(select(2, Jobs:Start({ Name = "Locked", Priority = 9 })) == Locked)
	assert(Jobs:Cancel("Locked") and not Jobs:Cancel("Locked"))

	-- adding to a job that already ended cleans up straight away
	assert(Jobs:Cancel("Orbit", "stop") and TakeLog() == "undo-orbit")
	Orbit:Add(Note("late"))
	Orbit:Cancel()
	assert(TakeLog() == "late" and Orbit.Value == "stop")

	-- a job that cancels itself stops at its next yield
	Jobs:Start({ Name = "Self" }, function(Self)
		Self:Add(Note("undo"))
		Self:Cancel()
		Note("tail")()
		Task.wait()
		Note("never")()
	end)
	Task.wait(0.05)
	assert(TakeLog() == "undo tail")

	-- failures clean up and get reported
	local Broken = Jobs:Start({ Name = "Broken" }, function(Self)
		Self:Add(Note("undo-broken"))
		error("oops")
	end)
	assert(Broken.Status == "Failed" and TakeLog() == "undo-broken")
	TakeError("job: Broken failed")

	-- a failing cleaner can't leave the replacement half started
	local Messy = Jobs:Start({ Name = "Messy", Tags = { "M" } })
	Messy:Add(Note("other"))
	Messy:Add(function()
		error("bad undo")
	end)
	local Next = Jobs:Start({ Name = "Next", Tags = { "M" } })
	assert(Next.Active and not Messy.Active and Jobs:Find("Messy") == nil and TakeLog() == "other")
	TakeError("bad undo")

	-- cleaning up can start another job, which wins over the one that's still starting
	Next:Add(function()
		Jobs:Start({ Name = "Newest", Tags = { "M" } })
	end)
	local Late = Jobs:Start({ Name = "Late", Tags = { "M" } }, Note("ran"))
	assert(not Late.Active and Jobs:Find("Newest") and TakeLog() == "")

	local Outcome
	Task.spawn(function()
		Outcome = { Jobs:Find("Newest"):Wait() }
	end)
	Jobs:CancelAll("bye")
	assert(Outcome[1] == "Cancelled" and Outcome[2] == "bye")
	assert(#Jobs.Running == 0 and not Esp.Active and not Guard.Active)
	assert(#Errors == 0, Errors[1])
end
