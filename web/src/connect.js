import { encode } from 'uqr'
import { validAddress, validPort } from './native.js'

export function validEndpoint(value) {
  if (!value || Object.keys(value).length !== 2) return false
  const { address, port } = value
  return typeof address === 'string' && validAddress(address) && !address.startsWith('127.') &&
    !address.startsWith('169.254.') && !address.startsWith('0.') && Number(address.split('.')[0]) < 224 &&
    Number.isInteger(port) && validPort(port)
}

export function connectLink(task, addresses) {
  if (task.externalServer || !['listening', 'connected'].includes(task.phase)) return ''
  const { address, port } = task.spec
  if (!validEndpoint({ address, port }) || !addresses.some(a => a.address === address)) return ''
  return `wifitest://connect?host=${address}&port=${port}`
}

// Draw only the locally encoded modules, never an HTML string from a URL.
export function qrPath(link) {
  const { data, size } = encode(link, { border: 4, ecc: 'M' })
  const path = data.map((row, y) => row.map((black, x) => black ? `M${x} ${y}h1v1h-1z` : '').join('')).join('')
  return { size, path }
}
