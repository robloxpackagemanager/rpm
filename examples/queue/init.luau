local Queue = {}

function Queue.New()
	local Items = {}
	local First, Last = 1, 0
	local Instance = {}

	function Instance.Push(Item)
		assert(Item ~= nil, "expected a value")
		Last += 1
		Items[Last] = Item
	end

	function Instance.Pop()
		if First > Last then
			return nil
		end

		local Item = Items[First]
		Items[First] = nil
		First += 1
		return Item
	end

	return Instance
end

return Queue
