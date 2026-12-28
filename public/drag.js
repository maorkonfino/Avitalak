// Moving an appointment by dragging it: with the mouse, or by holding a finger on it and then moving.
;(() => {
  const calendar = document.querySelector('.cal')
  if (!calendar) return
  const first = Number(calendar.dataset.first) // the minute of the day at the top; a pixel is a minute
  const STEP = 15
  const HOLD_MS = 400
  const EDGE = 70

  let drag = null

  const clock = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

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
    clearTimeout(drag.timer)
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

  const start = (item, point) => {
    cancel()
    drag = { item, x: point.clientX, y: point.clientY, from: [point.clientX, point.clientY], grabbed: point.clientY - item.getBoundingClientRect().top }
  }
  const moved = (point) => Math.hypot(point.clientX - drag.from[0], point.clientY - drag.from[1])
  const to = (point) => {
    drag.x = point.clientX
    drag.y = point.clientY
    follow()
  }
  // The click that ends a drag must not open the appointment.
  let justDropped = false
  const finish = () => {
    justDropped = true
    setTimeout(() => (justDropped = false), 100)
    drop()
  }
  calendar.addEventListener('click', (e) => justDropped && e.preventDefault(), true)

  calendar.addEventListener('mousedown', (e) => {
    const item = e.target.closest('[data-move]')
    if (item && e.button === 0) start(item, e)
  })
  document.addEventListener('mousemove', (e) => {
    if (!drag || drag.touch) return
    if (!drag.ghost) {
      if (moved(e) < 5) return
      lift()
    }
    to(e)
  })
  document.addEventListener('mouseup', () => {
    if (!drag || drag.touch) return
    if (drag.ghost) finish()
    else cancel()
  })

  calendar.addEventListener('touchstart', (e) => {
    const item = e.target.closest('[data-move]')
    if (!item || e.touches.length > 1) return cancel()
    start(item, e.touches[0])
    drag.touch = true
    drag.timer = setTimeout(lift, HOLD_MS)
  }, { passive: true })
  // Not passive: once lifted, the finger moves the appointment and not the page.
  document.addEventListener('touchmove', (e) => {
    if (!drag?.touch) return
    if (!drag.ghost) return moved(e.touches[0]) > 10 ? cancel() : undefined
    e.preventDefault()
    to(e.touches[0])
  }, { passive: false })
  document.addEventListener('touchend', (e) => {
    if (!drag?.touch) return
    if (!drag.ghost) return cancel()
    e.preventDefault()
    finish()
  }, { passive: false })
  document.addEventListener('touchcancel', () => drag?.touch && cancel())
  calendar.addEventListener('contextmenu', (e) => e.target.closest('[data-move]') && e.preventDefault())
})()
