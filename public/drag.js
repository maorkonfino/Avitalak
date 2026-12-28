// Moving an appointment by dragging it, with a finger or the mouse.
;(() => {
  const calendar = document.querySelector('.cal')
  if (!calendar) return
  const first = Number(calendar.dataset.first) // the minute of the day at the top; a pixel is a minute
  const STEP = 15
  const SLACK = 6 // a finger is never perfectly still, so less than this is a tap
  const EDGE = 70

  let drag = null

  const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

  // A link brings the phone's own long-press behaviour, which takes the gesture over. So the script opens it instead.
  for (const item of calendar.querySelectorAll('[data-move]')) {
    item.dataset.href = item.getAttribute('href')
    item.removeAttribute('href')
    item.tabIndex = 0
    item.setAttribute('role', 'link')
  }
  const open = (item) => location.assign(item.dataset.href)

  function lift() {
    const { item } = drag
    const ghost = item.cloneNode(true)
    ghost.classList.add('ghost')
    item.parentElement.append(ghost)
    item.classList.add('moving')
    navigator.vibrate?.(30)
    Object.assign(drag, { ghost, body: item.parentElement, top: parseFloat(item.style.top) })
    drag.scroller = setInterval(() => {
      const by = drag.y < EDGE ? -8 : drag.y > innerHeight - EDGE ? 8 : 0
      if (by) {
        scrollBy(0, by)
        follow()
      }
    }, 20)
  }

  /** Puts the copy under the pointer, on the day it is over, at the nearest quarter hour. */
  function follow() {
    const { ghost, x, y, grabbed } = drag
    const bodies = [...calendar.querySelectorAll('.cal-body')]
    const over = bodies.find((b) => {
      const r = b.getBoundingClientRect()
      return x >= r.left && x < r.right
    })
    if (over) drag.body = over
    const room = drag.body.offsetHeight - ghost.offsetHeight
    const wanted = y - drag.body.getBoundingClientRect().top - grabbed
    drag.top = Math.min(Math.max(Math.round(wanted / STEP) * STEP, 0), Math.floor(room / STEP) * STEP)
    if (ghost.parentElement !== drag.body) drag.body.append(ghost)
    ghost.style.top = `${drag.top}px`
    const time = ghost.querySelector('span')
    if (time) time.textContent = clock(first + drag.top)
  }

  function cancel() {
    if (!drag) return
    clearInterval(drag.scroller)
    drag.ghost?.remove()
    drag.item.classList.remove('moving')
    drag = null
  }

  async function drop() {
    const { item, body, top, ghost } = drag
    clearInterval(drag.scroller)
    const unmoved = body === item.parentElement && top === parseFloat(item.style.top)
    const time = clock(first + top)
    // Asked because the client is told by email and SMS the moment it is saved.
    if (unmoved || !confirm(`להעביר את ${item.dataset.name} ל${body.dataset.label} בשעה ${time}?\nתישלח אליה הודעה על השינוי.`)) return cancel()
    const moving = drag
    drag = null
    const res = await fetch(`/admin/appointments/${item.dataset.move}/move`, {
      method: 'POST',
      body: new URLSearchParams({ date: body.dataset.date, time }),
    }).catch(() => null)
    if (res?.ok) return location.reload()
    ghost.remove()
    moving.item.classList.remove('moving')
    alert(res?.status === 409 ? 'הזמן הזה חופף לתור אחר.' : 'לא הצלחנו להעביר את התור. רענני ונסי שוב.')
  }

  calendar.addEventListener('pointerdown', (e) => {
    const item = e.target.closest('[data-move]')
    if (!item || e.button !== 0 || !e.isPrimary) return
    cancel()
    drag = { item, id: e.pointerId, x: e.clientX, y: e.clientY, from: [e.clientX, e.clientY], grabbed: e.clientY - item.getBoundingClientRect().top }
  })
  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return
    if (!drag.ghost) {
      if (Math.hypot(e.clientX - drag.from[0], e.clientY - drag.from[1]) < SLACK) return
      lift()
    }
    drag.x = e.clientX
    drag.y = e.clientY
    follow()
  })
  document.addEventListener('pointerup', (e) => {
    if (!drag || e.pointerId !== drag.id) return
    if (drag.ghost) return drop()
    const { item } = drag
    cancel()
    open(item)
  })
  document.addEventListener('pointercancel', (e) => drag?.id === e.pointerId && cancel())
  calendar.addEventListener('keydown', (e) => e.key === 'Enter' && e.target.dataset.move && open(e.target))
  calendar.addEventListener('contextmenu', (e) => e.target.closest('[data-move]') && e.preventDefault())
})()
