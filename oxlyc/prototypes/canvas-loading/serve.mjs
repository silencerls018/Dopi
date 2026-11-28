import http from 'node:http'
import fs from 'node:fs'

const file = new URL('./index.html', import.meta.url)
const server = http.createServer((req, res) => {
  if (req.url.split('?')[0] !== '/') { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
  res.end(fs.readFileSync(file))
})
server.listen(0, '127.0.0.1', () => console.log(`Canvas loading preview: http://127.0.0.1:${server.address().port}/`))
