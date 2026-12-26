local Concurrency = {}

function Concurrency.Run(Jobs)
	local Threads = {}
	local Results = {}

	for Index, Job in Jobs do
		Threads[Index] = coroutine.create(Job)
	end

	local Remaining = #Threads
	while Remaining > 0 do
		for Index, Thread in Threads do
			if coroutine.status(Thread) ~= "dead" then
				local Ok, Value = coroutine.resume(Thread)
				if not Ok then
					error(Value, 2)
				end
				if coroutine.status(Thread) == "dead" then
					Results[Index] = Value
					Remaining -= 1
				end
			end
		end
	end

	return Results
end

return Concurrency
