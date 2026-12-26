return function(fn)
	local values = {}

	return function(key)
		if values[key] == nil then
			values[key] = fn(key)
		end
		return values[key]
	end
end
