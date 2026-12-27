const Search = document.querySelector("#q")
const Status = document.querySelector("#notice")

async function CopyText(Text) {
	if (navigator.clipboard?.writeText) {
		await navigator.clipboard.writeText(Text)
		return true
	}

	// On HTTP the Clipboard API is unavailable, and phones hide the inline import.
	const Focused = document.activeElement
	const Field = document.createElement("textarea")
	Field.className = "sr-only"
	Field.readOnly = true
	Field.value = Text
	document.body.append(Field)
	try {
		Field.focus({ preventScroll: true })
		Field.select()
		return document.execCommand("copy")
	} finally {
		Field.remove()
		Focused?.focus({ preventScroll: true })
	}
}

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

	const Text = Button.dataset.copy
	if (await CopyText(Text).catch(() => false)) {
		Button.classList.add("done")
		Status.textContent = "Copied to clipboard."
		setTimeout(() => {
			Button.classList.remove("done")
			Status.textContent = ""
		}, 1600)
	} else {
		const Code = Button.parentElement.querySelector("code")
		if (!Code?.getClientRects().length) {
			window.prompt("Copy this import", Text)
			return
		}
		const Range = document.createRange()
		Range.selectNodeContents(Code)
		const Selection = window.getSelection()
		Selection.removeAllRanges()
		Selection.addRange(Range)
		Status.textContent = "Copy the selected text."
	}
})
