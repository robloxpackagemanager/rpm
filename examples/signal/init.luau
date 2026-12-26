local Signal = {}

function Signal.New()
	local Listeners = {}
	local Instance = {}

	function Instance.Connect(Callback)
		local Key = {}
		Listeners[Key] = Callback

		return function()
			Listeners[Key] = nil
		end
	end

	function Instance.Fire(...)
		for _, Callback in table.clone(Listeners) do
			Callback(...)
		end
	end

	return Instance
end

return Signal
