// Only run on toolbar clicks. Each request belongs to the Wise tab we opened.
chrome.action.onClicked.addListener(async (tab) => {
  const target = { tabId: tab.id }
  const url = new URL(tab.url)
  if (url.origin === "https://wise.com") {
    const key = String(tab.id)
    const request = (await chrome.storage.session.get(key))[key]
    if (!request || Date.now() >= request.expires) {
      await chrome.storage.session.remove(key)
      await chrome.scripting.executeScript({
        target,
        func: () => alert("Start from Request via Wise on the invoice."),
      })
      return
    }
    const [{ result }] = await chrome.scripting.executeScript({
      target,
      func: fillRequest,
      args: [request],
    })
    if (result) await chrome.storage.session.remove(key)
    return
  }
  if (url.pathname !== "/invoices") return
  const [{ result }] = await chrome.scripting.executeScript({
    target,
    func: () => {
      const draft = document.querySelector("[data-wise-request]")?.dataset
      if (!draft)
        return alert("Choose Request via Wise on a sent AUD invoice first.")
      const { amount, reference, tag } = draft
      if (!/^\d+\.\d{2}$/.test(amount) || !reference || !/^@\S+$/.test(tag)) {
        return alert(
          "Enter the client's Wisetag, including @, before continuing."
        )
      }
      return { amount, reference, tag }
    },
  })
  if (!result) return
  const wise = await chrome.tabs.create({ url: "https://wise.com/home" })
  await chrome.storage.session.set({
    [wise.id]: { ...result, expires: Date.now() + 15 * 60_000 },
  })
})

chrome.tabs.onRemoved.addListener((id) =>
  chrome.storage.session.remove(String(id))
)

async function fillRequest({ amount, reference, tag }) {
  if (location.origin !== "https://wise.com") return false
  const summary = `${tag} · AUD ${amount} · ${reference}`
  function visible(element) {
    return (
      element.checkVisibility({
        visibilityProperty: true,
        opacityProperty: true,
      }) &&
      element.getBoundingClientRect().width > 0 &&
      element.getBoundingClientRect().height > 0
    )
  }
  function selectedAud(input, form) {
    // Inspect only the displayed selection next to the amount, never the list of options.
    for (let group = input.parentElement; group; group = group.parentElement) {
      const controls = [
        ...group.querySelectorAll('select, [role="combobox"], button'),
      ].filter(
        (control) =>
          visible(control) &&
          (!(control instanceof HTMLButtonElement) ||
            control.matches(
              '[aria-haspopup="listbox"], [aria-label*="currency" i], [role="combobox"]'
            ) ||
            /^[A-Z]{3}$/.test(control.innerText.trim()))
      )
      if (controls.length) {
        if (controls.length !== 1) return false
        const control = controls[0]
        if (control instanceof HTMLSelectElement) {
          return !control.multiple && control.value === "AUD"
        }
        if (control.getAttribute("aria-expanded") === "true") return false
        const selection =
          control instanceof HTMLInputElement
            ? control.value
            : control.innerText
        return selection.trim() === "AUD"
      }
      if (group === form) break
    }
    return false
  }

  function readForm() {
    const fields = [
      ...document.querySelectorAll(
        'input:not([type]), input[type="text"], input[type="number"], input[type="tel"], textarea'
      ),
    ].filter((field) => visible(field) && !field.disabled && !field.readOnly)
    function find(pattern) {
      const matches = fields.filter((field) =>
        pattern.test(
          [
            field.name,
            field.placeholder,
            field.getAttribute("aria-label"),
            ...Array.from(field.labels, (label) => label.innerText),
          ].join(" ")
        )
      )
      return matches.length === 1 ? matches[0] : null
    }
    const input = find(/\bamount\b/i)
    const note = find(/\b(note|reference|message)\b/i)
    const form = input?.closest('form, [role="dialog"], main')
    if (
      !form ||
      !note ||
      note === input ||
      !form.contains(note) ||
      !/\brequest\b/i.test(form.innerText) ||
      !selectedAud(input, form)
    )
      return null
    return { input, note }
  }

  function manual() {
    alert(
      `Check the request for ${tag} and enter any missing details manually.\n\n${summary}`
    )
    return false
  }

  const initial = readForm()
  if (
    !initial ||
    initial.note.value ||
    !/^(0([.]0*)?)?$/.test(initial.input.value)
  )
    return manual()
  if (
    !confirm(
      `Check that the selected client and currency match before filling.\n\n${summary}\n\nYou will still need to review and send in Wise.`
    )
  )
    return false
  function fill(field, value) {
    const prototype =
      field instanceof HTMLTextAreaElement
        ? HTMLTextAreaElement.prototype
        : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(prototype, "value").set.call(field, value)
    field.dispatchEvent(new Event("input", { bubbles: true }))
    field.dispatchEvent(new Event("change", { bubbles: true }))
  }
  async function readAfterRender() {
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve))
    )
    const current = readForm()
    return current && Number(current.input.value) === Number(amount)
      ? current
      : null
  }

  fill(initial.input, amount)
  const updated = await readAfterRender()
  if (!updated || updated.note.value) return manual()
  fill(updated.note, reference)
  const final = await readAfterRender()
  return final?.note.value === reference || manual()
}
