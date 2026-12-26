const Search = document.querySelector("#q")
const Status = document.querySelector("#notice")

document.addEventListener("keydown", (Event) => {
	if (!Search || Event.ctrlKey || Event.metaKey || Event.altKey) return
	if (Event.key === "/" && document.activeElement !== Search) {
		Event.preventDefault()
		Search.focus()
	}
})

document.addEventListener("click", async (Event) => {
	const Button = Event.target.closest("[data-copy]")
	if (!Button) return

	try {
		await navigator.clipboard.writeText(Button.dataset.copy)
		Button.classList.add("done")
		Status.textContent = "Copied to clipboard."
		setTimeout(() => {
			Button.classList.remove("done")
			Status.textContent = ""
		}, 1600)
	} catch {
		const Range = document.createRange()
		Range.selectNodeContents(Button.parentElement.querySelector("code"))
		const Selection = window.getSelection()
		Selection.removeAllRanges()
		Selection.addRange(Range)
		Status.textContent = "Copy the selected text."
	}
})
