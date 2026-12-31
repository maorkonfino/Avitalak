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
    // Where it would land, told where the finger does not hide it: the time beside the hours with a line
    // across the days, and the day with the whole time at the bottom of the screen.
    const marker = add(calendar, 'cal-marker')
    const line = add(calendar, 'cal-line')
    const tip = add(document.body, 'cal-tip')
    Object.assign(drag, { ghost, marker, line, tip, body: item.parentElement, top: parseFloat(item.style.top) })
    drag.scroller = setInterval(() => {
      const by = drag.y < EDGE ? -8 : drag.y > innerHeight - EDGE ? 8 : 0
      if (by) {
        scrollBy(0, by)
        follow()
      }
    }, 20)
  }

  const add = (parent, name) => {
    const element = document.createElement('div')
    element.className = name
    parent.append(element)
    return element
  }

  function showWhere() {
    const { item, ghost, marker, line, tip, body, top } = drag
    const from = first + top
    const end = top + ghost.offsetHeight
    // Only booked ones are in the way, each with the break after it; the server has the last word.
    const rest = Number(item.dataset.buffer) || 0
    drag.clash = [...body.querySelectorAll('[data-move]')].some((other) => {
      if (other === item || other === ghost || other.dataset.move === item.dataset.move) return false
      const at = parseFloat(other.style.top)
      return top < at + parseFloat(other.style.height) + (Number(other.dataset.buffer) || 0) && end + rest > at
    })
    const y = body.getBoundingClientRect().top - calendar.getBoundingClientRect().top + top
    marker.style.top = line.style.top = `${y}px`
    marker.textContent = clock(from)
    tip.textContent = `${body.dataset.label} · ${clock(from)}–${clock(first + end)}${drag.clash ? ' · תפוס' : ''}`
    for (const element of [ghost, marker, tip]) element.classList.toggle('clash', drag.clash)
    for (const day of calendar.querySelectorAll('.cal-day')) day.classList.toggle('target', day.contains(body))
  }

  /** Everything the drag added to the page. */
  function tidy({ ghost, marker, line, tip }) {
    for (const element of [ghost, marker, line, tip]) element?.remove()
    for (const day of calendar.querySelectorAll('.cal-day.target')) day.classList.remove('target')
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
    const before = `${drag.body.dataset.date} ${drag.top}`
    drag.top = Math.min(Math.max(Math.round(wanted / STEP) * STEP, 0), Math.floor(room / STEP) * STEP)
    if (ghost.parentElement !== drag.body) drag.body.append(ghost)
    ghost.style.top = `${drag.top}px`
    const time = ghost.querySelector('span')
    if (time) time.textContent = clock(first + drag.top)
    // A small tick at each step, on phones that can.
    if (before !== `${drag.body.dataset.date} ${drag.top}`) navigator.vibrate?.(8)
    showWhere()
  }

  function cancel() {
    if (!drag) return
    clearInterval(drag.scroller)
    tidy(drag)
    drag.item.classList.remove('moving')
    drag = null
  }

  async function drop() {
    const { item, body, top, ghost } = drag
    clearInterval(drag.scroller)
    const unmoved = body === item.parentElement && top === parseFloat(item.style.top)
    if (!unmoved && drag.clash) {
      cancel()
      return alert('הזמן הזה חופף לתור אחר.')
    }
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
    tidy(moving)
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
