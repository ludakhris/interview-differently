import { publicFetch } from './public-url'

jest.mock('node:dns/promises', () => ({
  lookup: jest.fn(async (host: string) =>
    host === 'inside.example'
      ? [{ address: '10.0.0.5', family: 4 }]
      : [{ address: '93.184.216.34', family: 4 }]
  ),
}))

describe('publicFetch', () => {
  const real = global.fetch
  beforeEach(() => {
    global.fetch = jest.fn(async () => new Response('{}')) as never
  })
  afterAll(() => {
    global.fetch = real
  })

  it('refuses a public name that resolves inside the network, and sends nothing', async () => {
    await expect(publicFetch('https://inside.example/jwks')).rejects.toThrow(/inside the network/)
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('sends a request to a public address', async () => {
    await publicFetch('https://lms.example/jwks')
    expect(global.fetch).toHaveBeenCalled()
  })
})
