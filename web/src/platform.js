import { createContext } from 'preact'
import { useContext } from 'preact/hooks'

export const Platform = createContext('darwin')

export function capabilities(platform = 'darwin') {
  const mobile = platform === 'ios' || platform === 'android'
  const windows = platform === 'windows'
  const linux = platform === 'linux'
  return { mobile, windows, linux, radio: platform === 'darwin' || windows || linux, discovery: platform === 'darwin' }
}

export function initialInterface(platform, addresses) {
  if (platform === 'linux') return addresses.find(a => a.address.startsWith('127.'))
  return addresses.find(a => !a.address.startsWith('127.')) ?? addresses[0]
}

export function usePlatform() {
  return capabilities(useContext(Platform))
}
