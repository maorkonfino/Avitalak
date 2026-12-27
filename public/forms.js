// The browser words "you must fill this" in its own language; the site is in Hebrew.
;(() => {
  const text = (el) => {
    if (el.validity.valueMissing) {
      if (el.type === 'checkbox') return 'צריך לסמן את התיבה כדי להמשיך.'
      if (el.type === 'radio') return 'צריך לבחור אחת מהאפשרויות.'
      if (el.tagName === 'SELECT') return 'צריך לבחור מהרשימה.'
      return 'צריך למלא את השדה הזה.'
    }
    return el.type === 'email' ? 'כתובת הדוא"ל לא תקינה.' : 'הערך בשדה לא תקין.'
  }
  const reset = (form) => {
    for (const el of form ? form.elements : []) el.setCustomValidity?.('')
  }

  // "invalid" does not bubble, so it is caught on the way down.
  document.addEventListener('invalid', (e) => {
    e.target.setCustomValidity('')
    if (!e.target.validity.valid) e.target.setCustomValidity(text(e.target))
  }, true)
  // A custom message keeps a field invalid, so it is dropped on any change and before each new check.
  for (const type of ['input', 'change']) document.addEventListener(type, (e) => reset(e.target.form), true)
  document.addEventListener('click', (e) => reset(e.target.closest?.('button, input[type=submit]')?.form), true)
})()
