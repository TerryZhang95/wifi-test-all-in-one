import { measure } from './measure.js'

measure(data => postMessage(data)).then(
  results => postMessage({ phase: 'complete', results }),
  error => {
    let message = error.message
    if (error.name === 'TimeoutError' || error.name === 'AbortError') message = 'Request timed out. Check your connection and retry.'
    if (error instanceof TypeError || error instanceof SyntaxError) message = 'Cannot reach the test server. Check the server and your connection.'
    postMessage({ phase: 'error', message })
  },
)
