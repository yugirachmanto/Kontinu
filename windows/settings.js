const api = window.printerSettings
const status = document.getElementById('status')
const rows = document.getElementById('rows')
const fields = []

const el = (tag, props = {}, children = []) => {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}
const option = (value, label) => el('option', { value, textContent: label })

/** Satu peran cetak: jenis sambungan, lalu isiannya. */
function addRow(role, label, empty, saved, data) {
  const kind = el('select', { className: 'kind', ariaLabel: `Sambungan ${label}` }, [
    option('', empty),
    option('windows', 'Printer Windows (USB atau Bawaan)'),
    option('com', 'Port COM'),
    option('lan', 'Alamat LAN'),
  ])
  // Pilihan yang tersimpan tetap ditampilkan walau printer atau port itu sedang tidak terpasang.
  const withSaved = (list, value) => (value && !list.includes(value) ? [...list, value] : list)
  const printer = el('select', { ariaLabel: 'Printer Windows' }, withSaved(data.printers, saved?.name).map(n => option(n, n)))
  const port = el('select', { ariaLabel: 'Port COM' }, withSaved(data.ports, saved?.port).map(p => option(p, p)))
  const baud = el('select', { ariaLabel: 'Kecepatan' }, data.bauds.map(b => option(String(b), `${b} baud`)))
  const ip = el('input', { ariaLabel: 'Alamat IP', placeholder: '192.168.1.50', value: saved?.ip ?? '' })
  const test = el('button', { type: 'button', textContent: 'Tes Cetak' })
  kind.value = saved?.type ?? ''
  if (saved?.name) printer.value = saved.name
  if (saved?.port) port.value = saved.port
  baud.value = String(saved?.baud ?? data.bauds[0])

  const value = () =>
    kind.value === 'windows' ? { type: 'windows', name: printer.value }
    : kind.value === 'com' ? { type: 'com', port: port.value, baud: Number(baud.value) }
    : kind.value === 'lan' ? { type: 'lan', ip: ip.value.trim() }
    : null
  const show = () => {
    printer.hidden = kind.value !== 'windows'
    port.hidden = baud.hidden = kind.value !== 'com'
    ip.hidden = kind.value !== 'lan'
    test.hidden = kind.value === ''
  }
  kind.addEventListener('change', show)
  test.addEventListener('click', async () => {
    status.textContent = `Mengirim ke ${label}...`
    const result = await api.test(value())
    status.textContent = result.ok ? `Terkirim ke ${label}. Periksa kertasnya.` : `${label}: ${result.error}`
  })
  show()
  rows.append(el('fieldset', {}, [el('legend', { textContent: label }), kind, el('div', { className: 'row' }, [printer, port, baud, ip, test])]))
  fields.push({ role, label, value, kind })
}

api.load().then(data => {
  addRow('struk', 'Printer Struk', 'Ikuti Alamat di Kontinu', data.targets.struk, data)
  addRow('tiket', 'Printer Tiket Dapur', 'Sama dengan Printer Struk', data.targets.tiket, data)
  for (const [role, name] of Object.entries(data.roles)) addRow(role, `Printer ${name}`, 'Ikuti Tiket Dapur', data.targets[role], data)
})

document.getElementById('save').addEventListener('click', async () => {
  const bad = fields.find(f => f.kind.value === 'lan' && !/^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(f.value().ip))
  if (bad) return void (status.textContent = `${bad.label}: isi alamat IP jaringan lokal.`)
  await api.save(Object.fromEntries(fields.map(f => [f.role, f.value()])))
  status.textContent = 'Printer tersimpan.'
})
