// Lets her crop a chosen photo, shrinks it on the phone, then sends it: phone photos are far too large to store as they are.
;(() => {
  const FAILED = 'לא הצלחנו לקרוא את התמונה. נסי תמונה אחרת.'
  const MAX_ZOOM = 4

  /** Resolves to the part of the image inside the frame, or null when she cancels. */
  function crop(image, ratio) {
    const dialog = document.createElement('dialog')
    dialog.className = 'crop'
    dialog.innerHTML = `<p>גררי את התמונה למקום הרצוי</p><canvas></canvas>
      <label>הגדלה<input type="range" min="1" max="${MAX_ZOOM}" step="0.01" value="1"></label>
      <p class="row"><button type="button" value="save">שמירה</button><button type="button" class="ghost" value="cancel">ביטול</button></p>`
    document.body.append(dialog)
    const canvas = dialog.querySelector('canvas')
    const slider = dialog.querySelector('input')
    const width = Math.min(320, window.innerWidth * 0.94 - 32, window.innerHeight * 0.5 * ratio)
    const height = width / ratio
    const sharp = window.devicePixelRatio || 1
    canvas.width = width * sharp
    canvas.height = height * sharp
    canvas.style.width = `${width}px`
    const fit = Math.max(width / image.width, height / image.height)
    let zoom = 1
    let x = (width - image.width * fit) / 2
    let y = (height - image.height * fit) / 2

    const draw = () => {
      const scale = fit * zoom
      x = Math.min(0, Math.max(width - image.width * scale, x))
      y = Math.min(0, Math.max(height - image.height * scale, y))
      canvas.getContext('2d').drawImage(image, x * sharp, y * sharp, image.width * scale * sharp, image.height * scale * sharp)
    }
    // The middle of the frame stays where it is while zooming.
    const zoomTo = (next) => {
      const to = Math.min(MAX_ZOOM, Math.max(1, next))
      x = width / 2 - ((width / 2 - x) * to) / zoom
      y = height / 2 - ((height / 2 - y) * to) / zoom
      zoom = to
      slider.value = String(to)
      draw()
    }
    slider.addEventListener('input', () => zoomTo(Number(slider.value)))

    // One finger drags, two pinch.
    const fingers = new Map()
    const apart = () => {
      const [a, b] = [...fingers.values()]
      return Math.hypot(a.x - b.x, a.y - b.y)
    }
    canvas.addEventListener('pointerdown', (e) => {
      canvas.setPointerCapture(e.pointerId)
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    })
    canvas.addEventListener('pointermove', (e) => {
      const last = fingers.get(e.pointerId)
      if (!last) return
      const before = fingers.size === 2 ? apart() : 0
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (before) return zoomTo((zoom * apart()) / before)
      x += e.clientX - last.x
      y += e.clientY - last.y
      draw()
    })
    for (const type of ['pointerup', 'pointercancel']) canvas.addEventListener(type, (e) => fingers.delete(e.pointerId))

    return new Promise((done) => {
      const finish = (part) => {
        dialog.remove()
        done(part)
      }
      dialog.addEventListener('cancel', () => finish(null))
      dialog.addEventListener('click', (e) => {
        const chosen = e.target.closest('button')?.value
        if (!chosen) return
        const scale = fit * zoom
        finish(chosen === 'save' ? { x: -x / scale, y: -y / scale, width: width / scale, height: height / scale } : null)
      })
      dialog.showModal()
      draw()
    })
  }

  async function shrink(image, part) {
    const canvas = document.createElement('canvas')
    let blob
    for (const [side, quality] of [[1400, 0.82], [1200, 0.75], [1000, 0.7], [800, 0.65]]) {
      const scale = Math.min(1, side / Math.max(part.width, part.height))
      canvas.width = Math.round(part.width * scale)
      canvas.height = Math.round(part.height * scale)
      canvas.getContext('2d').drawImage(image, part.x, part.y, part.width, part.height, 0, 0, canvas.width, canvas.height)
      blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality))
      if (blob.size <= 350000) break
    }
    return blob
  }

  for (const input of document.querySelectorAll('input[type=file]')) {
    input.addEventListener('change', async () => {
      const file = input.files[0]
      if (!file) return
      try {
        const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
        const [across, down] = (input.dataset.ratio || '1/1').split('/').map(Number)
        const part = await crop(image, across / down)
        // Cleared, so that choosing the same photo again opens the frame again.
        if (!part) return (input.value = '')
        const list = new DataTransfer()
        list.items.add(new File([await shrink(image, part)], 'photo.jpg', { type: 'image/jpeg' }))
        input.files = list.files
        input.form.submit()
      } catch {
        alert(FAILED)
      }
    })
  }
})()
