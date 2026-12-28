// Shows the matching clients while the name, phone or email is being typed.
;(() => {
  const form = document.querySelector('form.search')
  const input = form.querySelector('input')
  let timer
  let latest = 0

  async function show() {
    const asked = ++latest
    const url = `${form.action}?q=${encodeURIComponent(input.value.trim())}`
    const res = await fetch(url)
    const page = new DOMParser().parseFromString(await res.text(), 'text/html')
    const found = page.getElementById('results')
    // An older answer must not replace a newer one; a signed-out page has no results.
    if (asked !== latest) return
    if (!found) return location.assign(url)
    document.getElementById('results').replaceWith(found)
    // So that going back from a card finds the same search.
    history.replaceState(null, '', url)
  }

  input.addEventListener('input', () => {
    clearTimeout(timer)
    timer = setTimeout(show, 250)
  })
  form.addEventListener('submit', (e) => {
    e.preventDefault()
    input.blur()
  })
})()
