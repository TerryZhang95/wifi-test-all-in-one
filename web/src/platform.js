import { createContext } from 'preact'
import { useContext } from 'preact/hooks'

export const Platform = createContext('darwin')

export function capabilities(platform = 'darwin') {
  const mobile = platform === 'ios' || platform === 'android'
  return { mobile, windows: platform === 'windows', radio: platform === 'darwin' || platform === 'windows', discovery: platform === 'darwin' }
}

export function usePlatform() {
  return capabilities(useContext(Platform))
}
