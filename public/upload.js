// Shrinks a chosen photo on the phone, then sends it: phone photos are far too large to store as they are.
for (const input of document.querySelectorAll('input[type=file]')) {
  input.addEventListener('change', async () => {
    const file = input.files[0]
    if (!file) return
    try {
      const image = await createImageBitmap(file, { imageOrientation: 'from-image' })
      const canvas = document.createElement('canvas')
      let blob
      for (const [side, quality] of [[1400, 0.82], [1200, 0.75], [1000, 0.7], [800, 0.65]]) {
        const scale = Math.min(1, side / Math.max(image.width, image.height))
        canvas.width = Math.round(image.width * scale)
        canvas.height = Math.round(image.height * scale)
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
        blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', quality))
        if (blob.size <= 350000) break
      }
      const list = new DataTransfer()
      list.items.add(new File([blob], 'photo.jpg', { type: 'image/jpeg' }))
      input.files = list.files
      input.form.submit()
    } catch {
      alert('לא הצלחנו לקרוא את התמונה. נסי תמונה אחרת.')
    }
  })
}
