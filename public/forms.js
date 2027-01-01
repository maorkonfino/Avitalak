// The browser's own "you must fill this" is in its language and breaks into several lines.
;(() => {
  const text = (el) => {
    if (el.dataset.error) return el.dataset.error
    if (el.validity.valueMissing) {
      if (el.type === 'checkbox') return 'יש לסמן את התיבה'
      if (el.type === 'radio' || el.tagName === 'SELECT') return 'יש לבחור אפשרות'
      return 'יש למלא שדה זה'
    }
    return el.type === 'email' ? 'דוא"ל לא תקין' : 'ערך לא תקין'
  }
  const clear = (scope) => scope?.querySelectorAll('.field-error').forEach((e) => e.remove())
  let shown = false

  // "invalid" does not bubble, so it is caught on the way down.
  document.addEventListener('invalid', (e) => {
    e.preventDefault()
    const el = e.target
    const place = el.closest('.slots') || el.closest('label') || el
    if (place.nextElementSibling?.classList.contains('field-error')) return
    const message = document.createElement('p')
    message.className = 'field-error'
    message.setAttribute('role', 'alert')
    message.textContent = text(el)
    place.after(message)
    // Without the browser's popup, nothing else brings the first problem into view.
    if (!shown) {
      shown = true
      el.focus()
      message.scrollIntoView({ block: 'nearest' })
      setTimeout(() => (shown = false))
    }
  }, true)
  for (const type of ['input', 'change']) document.addEventListener(type, (e) => clear(e.target.form), true)
  document.addEventListener('click', (e) => clear(e.target.closest?.('button, input[type=submit]')?.form), true)
})()

// A "saved" or "sent" message travels in the address. It is shown once, so a refresh does not repeat it.
;(() => {
  const url = new URL(location.href)
  const once = ['notice', 'saved', 'tested', 'done', 'booked', 'waiting', 'taken'].filter((name) => url.searchParams.has(name))
  if (!once.length) return
  for (const name of once) url.searchParams.delete(name)
  history.replaceState(history.state, '', url)
})()

// A list of tick boxes that drops down, where "all" and particular ones exclude each other.
document.addEventListener('change', (e) => {
  const list = e.target.closest?.('[data-picks]')
  if (!list) return
  const all = list.querySelector('[data-all]')
  const each = [...list.querySelectorAll('input[type=checkbox]:not([data-all])')]
  if (e.target === all) for (const box of each) box.checked = false
  const chosen = each.filter((box) => box.checked).length
  all.checked = chosen === 0
  list.querySelector('summary').textContent = chosen === 0 ? 'כל הטיפולים' : chosen === 1 ? 'טיפול אחד' : `${chosen} טיפולים`
})

// A list of her clients that narrows as she types; choosing one fills the details below it.
;(() => {
  const box = document.querySelector('[data-clients]')
  if (!box) return
  const form = box.closest('form')
  const list = box.querySelector('details')
  const search = box.querySelector('input[type=search]')
  const options = [...box.querySelectorAll('.option')]
  const { clientId, name, phone, email } = form.elements
  const plain = (v) => v.toLowerCase().replace(/[-\s]/g, '')
  // A client from the list may have no phone on their card, and needs none typed.
  const need = () => (phone.required = !clientId.value)

  search.addEventListener('input', () => {
    const wanted = plain(search.value)
    for (const option of options) option.hidden = !plain(`${option.dataset.name} ${option.dataset.phone}`).includes(wanted)
  })
  search.addEventListener('keydown', (e) => e.key === 'Enter' && e.preventDefault())
  box.addEventListener('click', (e) => {
    const option = e.target.closest('.option')
    if (!option) return
    clientId.value = option.dataset.id
    name.value = option.dataset.name
    phone.value = option.dataset.phone
    email.value = option.dataset.email
    list.querySelector('summary').textContent = option.dataset.name
    list.open = false
    need()
  })
  // Typing over the details means someone else.
  for (const field of [name, phone, email]) {
    field.addEventListener('input', () => {
      clientId.value = ''
      list.querySelector('summary').textContent = 'בחירת לקוחה'
      need()
    })
  }
  need()
})()
