// Release notes shortcuts, shared by Learn Differently's page and Interview Differently's (one folder down).
// Area chips (pick one or more; All clears them) and the search narrow the entries; a month with nothing left
// hides. Pressing a picture opens it full size on the page. A page without chips has the search alone.
;(function () {
  var entries = Array.prototype.slice.call(document.querySelectorAll('.entry'))
  var months = document.querySelectorAll('.month')
  var chips = Array.prototype.slice.call(document.querySelectorAll('.chips button'))
  var qbox = document.getElementById('q')
  var none = document.getElementById('none')
  var picked = {}
  var q = ''
  var text = {}
  entries.forEach(function (e) {
    text[e.id] = e.textContent.replace(/\s+/g, ' ').toLowerCase()
  })
  function apply() {
    var anyPicked = Object.keys(picked).length > 0
    var shown = 0
    entries.forEach(function (e) {
      var ok = (!anyPicked || picked[e.dataset.area]) && (!q || text[e.id].indexOf(q) !== -1)
      e.hidden = !ok
      if (ok) shown++
    })
    Array.prototype.forEach.call(months, function (m) {
      m.hidden = !m.querySelector('.entry:not([hidden])')
    })
    none.hidden = shown > 0
    chips.forEach(function (b) {
      var on = b.dataset.area === 'all' ? !anyPicked : !!picked[b.dataset.area]
      b.setAttribute('aria-pressed', on ? 'true' : 'false')
    })
  }
  chips.forEach(function (b) {
    b.addEventListener('click', function () {
      if (b.dataset.area === 'all') picked = {}
      else if (picked[b.dataset.area]) delete picked[b.dataset.area]
      else picked[b.dataset.area] = true
      apply()
    })
  })
  qbox.addEventListener('input', function () {
    q = qbox.value.trim().toLowerCase()
    apply()
  })

  // Picture viewer: one picture, full size, closed by Escape, the close button or a click outside.
  var lb = document.createElement('div')
  lb.className = 'lb'
  lb.hidden = true
  lb.setAttribute('role', 'dialog')
  lb.setAttribute('aria-modal', 'true')
  lb.setAttribute('aria-label', 'Picture viewer')
  lb.innerHTML =
    '<button type="button" class="lb-close" aria-label="Close viewer">×</button>' +
    '<div class="lb-stage"><img alt="" /></div>' +
    '<div class="lb-cap" aria-live="polite"></div>'
  document.body.appendChild(lb)
  var img = lb.querySelector('img')
  var cap = lb.querySelector('.lb-cap')
  var close = lb.querySelector('.lb-close')
  var opener = null
  function shut() {
    lb.hidden = true
    document.body.style.overflow = ''
    if (opener) opener.focus()
  }
  document.querySelectorAll('.shot a').forEach(function (a) {
    a.addEventListener('click', function (ev) {
      ev.preventDefault()
      opener = a
      img.src = a.href
      img.alt = a.querySelector('img').alt
      cap.textContent = a.parentNode.querySelector('figcaption').textContent
      lb.hidden = false
      document.body.style.overflow = 'hidden'
      close.focus()
    })
  })
  close.addEventListener('click', shut)
  lb.addEventListener('click', function (ev) {
    if (ev.target === lb || ev.target.classList.contains('lb-stage')) shut()
  })
  document.addEventListener('keydown', function (ev) {
    if (lb.hidden) return
    if (ev.key === 'Escape') shut()
    else if (ev.key === 'Tab') {
      ev.preventDefault()
      close.focus()
    }
  })
})()
