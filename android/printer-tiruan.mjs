// Printer LAN tiruan untuk uji di laptop: node android/printer-tiruan.mjs [port]
// Menerima byte ESC/POS dan menampilkan ukuran serta teksnya. Tidak mencetak apa pun.
import { createServer } from 'node:net'

const port = Number(process.argv[2] ?? 9100)
createServer(socket => {
  const parts = []
  socket.on('data', d => parts.push(d))
  socket.on('end', () => {
    const data = Buffer.concat(parts)
    console.log(`--- ${data.length} byte dari ${socket.remoteAddress}`)
    console.log(data.toString('latin1').replace(/[^\x20-\x7e\n]/g, ''))
  })
}).listen(port, () => console.log(`Printer tiruan di port ${port}`))
