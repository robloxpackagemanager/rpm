local Signal = {}

function Signal.new()
	local listeners = {}
	local signal = {}

	function signal.connect(callback)
		local key = {}
		listeners[key] = callback

		return function()
			listeners[key] = nil
		end
	end

	function signal.fire(...)
		for _, callback in pairs(table.clone(listeners)) do
			callback(...)
		end
	end

	return signal
end

return Signal
