// Connect only to schedule the job or read the finished result.
import { readFileSync } from 'node:fs'
const socket = new WebSocket(process.argv[2])
const expression = readFileSync(0, 'utf8')
const result = await new Promise((resolve, reject) => {
  socket.onopen = () => socket.send(JSON.stringify({
    id: 1, method: 'Runtime.evaluate', params: { expression, returnByValue: true }
  }))
  socket.onmessage = e => {
    const { id, result, error } = JSON.parse(e.data)
    if (id !== 1) return
    if (error || result.exceptionDetails) reject(Error(JSON.stringify(error || result.exceptionDetails)))
    else resolve(result.result.value)
  }
  socket.onerror = () => reject(Error('Local browser connection failed'))
})
socket.close()
console.log(JSON.stringify(result ?? null))
