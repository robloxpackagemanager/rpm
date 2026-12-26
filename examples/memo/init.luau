return function(Compute)
	local Values = {}

	return function(Key)
		if Values[Key] == nil then
			Values[Key] = Compute(Key)
		end
		return Values[Key]
	end
end
