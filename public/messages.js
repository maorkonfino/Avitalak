// Ready-made messages, insert buttons, name search and a preview for the messages page.
const $ = (id) => document.getElementById(id)
const body = $('body')

for (const button of document.querySelectorAll('[data-insert]')) {
  button.addEventListener('click', () => {
    const field = button.closest('form, fieldset').querySelector('textarea')
    field.setRangeText(button.dataset.insert, field.selectionStart, field.selectionEnd, 'end')
    field.focus()
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

for (const button of document.querySelectorAll('[data-body]')) {
  button.addEventListener('click', () => {
    if (body.value.trim() && !confirm('להחליף את מה שכתבת?')) return
    $('subject').value = button.dataset.subject
    body.value = button.dataset.body
    preview()
  })
}

const ticked = () => [...document.querySelectorAll('input[name=client]:checked')]

function preview() {
  const first = ticked()[0]?.closest('label').querySelector('span').textContent || 'דנה'
  const text = ($('greet').checked ? 'היי {שם},\n\n' : '') + body.value
  $('preview').hidden = !body.value.trim()
  $('preview').textContent = text.replaceAll('{שם}', first)
  $('count').textContent = ticked().length ? `נבחרו ${ticked().length}` : ''
}

// The page that edits one automatic message has the insert buttons only.
if ($('find')) {
  $('find').addEventListener('input', (event) => {
    const wanted = event.target.value.trim()
    for (const row of document.querySelectorAll('.people li')) row.hidden = !row.querySelector('span').textContent.includes(wanted)
  })
  // Enter in the search box must not send the message.
  $('find').addEventListener('keydown', (event) => event.key === 'Enter' && event.preventDefault())
  document.querySelector('.compose').addEventListener('input', preview)
  // An SMS has no subject, so none is asked for when that is all that is sent.
  for (const way of document.querySelectorAll('input[name=via]')) {
    way.addEventListener('change', () => ($('subject').required = way.value !== 'sms'))
  }
  preview()
}
