import { vi } from 'vitest'

// Upstream's update requests go through the main HTTP client (#65365). Import this first so they
// reach the Electron `net.fetch` a test mocks, never the network.
vi.mock('../../network/http-client', async () => {
  const { net } = await import('electron')
  return {
    getMainHttpClient: () => ({
      fetch: (url: string, init?: RequestInit) => net.fetch(url, init),
      proxySession: () => null
    })
  }
})
