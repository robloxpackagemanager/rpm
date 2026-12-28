local function Is(self, Target)
	local Current = self.Class
	while Current do
		if Current == Target then
			return true
		end
		Current = Current.Super
	end
	return false
end

local function Describe(self)
	return self.ClassName
end

-- Luau doesn't look metamethods up through __index, so subclasses need their own copy.
local function InheritMetamethods(Class)
	local Parent = Class.Super
	while Parent do
		for Key, Value in Parent do
			if type(Key) == "string" and Key:sub(1, 2) == "__" and rawget(Class, Key) == nil then
				Class[Key] = Value
			end
		end
		Parent = Parent.Super
	end
end

return function(Name, Super)
	assert(type(Name) == "string", "class: expected a name")
	assert(Super == nil or type(Super) == "table" and Super.New, "class: expected a class to extend")

	local Class = setmetatable({ ClassName = Name, Super = Super }, { __index = Super })
	Class.Class = Class
	Class.__index = Class
	if not Super then
		Class.Is = Is
		Class.__tostring = Describe
	end

	local Ready = false
	function Class.New(...)
		-- Wait for the first object so metamethods added after Class() still count.
		if not Ready then
			Ready = true
			InheritMetamethods(Class)
		end

		local Object = setmetatable({}, Class)
		if Class.Init then
			Object:Init(...)
		end
		return Object
	end

	return Class
end
