local Queue = {}

function Queue.new()
	local items = {}
	local first, last = 1, 0
	local queue = {}

	function queue.push(item)
		assert(item ~= nil, "expected a value")
		last += 1
		items[last] = item
	end

	function queue.pop()
		if first > last then
			return nil
		end

		local item = items[first]
		items[first] = nil
		first += 1
		return item
	end

	return queue
end

return Queue
