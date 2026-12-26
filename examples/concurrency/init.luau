local concurrency = {}

function concurrency.run(jobs)
	local threads = {}
	local results = {}

	for index, job in ipairs(jobs) do
		threads[index] = coroutine.create(job)
	end

	local remaining = #threads
	while remaining > 0 do
		for index, thread in ipairs(threads) do
			if coroutine.status(thread) ~= "dead" then
				local ok, value = coroutine.resume(thread)
				if not ok then
					error(value, 2)
				end
				if coroutine.status(thread) == "dead" then
					results[index] = value
					remaining -= 1
				end
			end
		end
	end

	return results
end

return concurrency
