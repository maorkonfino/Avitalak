// The browser writes a date in the device's language (month first on an English one), so it is written over.
;(() => {
  for (const input of document.querySelectorAll('input[type=date]')) {
    const box = document.createElement('span')
    box.className = 'date-box'
    const shown = document.createElement('span')
    shown.setAttribute('aria-hidden', 'true')
    input.before(box)
    box.append(input, shown)
    const show = () => {
      shown.textContent = input.value ? input.value.split('-').reverse().join('/') : 'יום/חודש/שנה'
      shown.className = input.value ? '' : 'empty'
    }
    input.addEventListener('input', show)
    input.addEventListener('change', show)
    input.form?.addEventListener('reset', () => setTimeout(show))
    // Typing blind into hidden parts would be confusing: a click anywhere opens the calendar.
    input.addEventListener('click', () => {
      try {
        input.showPicker()
      } catch {}
    })
    show()
  }
})()
