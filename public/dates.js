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

  // An end date starts from the start date, so its calendar opens there and not on today.
  for (const start of document.querySelectorAll('input[type=date][name=date]')) {
    const end = start.form?.querySelector('input[name=to], input[name=dateTo]')
    if (!end) continue
    const earliest = end.min
    let before = start.value
    const follow = () => {
      end.min = start.value || earliest
      // Keeps an end she chose herself; moves one that only copied the old start.
      if (!end.value || end.value === before || end.value < start.value) {
        end.value = start.value
        end.dispatchEvent(new Event('input', { bubbles: true }))
      }
      before = start.value
    }
    start.addEventListener('input', follow)
    start.addEventListener('change', follow)
  }
})()
