import { BadRequestException, NotFoundException } from '@nestjs/common'
import { MemoryLtiStore } from '../lti/lti-store'
import { DidController } from './did.controller'

const me = { userId: 'u1' } as never
const other = { userId: 'u2' } as never

async function setup(owned: string[] = ['strm_1']) {
  const service = {
    createStream: jest.fn().mockResolvedValue({ id: 'strm_new' }),
    sendAnswer: jest.fn().mockResolvedValue({}),
    sendIceCandidate: jest.fn().mockResolvedValue({}),
    sendTalk: jest.fn().mockResolvedValue({}),
    closeStream: jest.fn().mockResolvedValue({}),
  }
  const store = new MemoryLtiStore()
  for (const id of owned) await store.put('did-stream', id, 'u1', 3600)
  return { service, store, c: new DidController(service as never, store) }
}

describe('DidController input checks', () => {
  it('refuses a malformed body with a 400 and calls D-ID for none of them', async () => {
    const { c, service } = await setup()
    const bad = (p: Promise<unknown>) => expect(p).rejects.toBeInstanceOf(BadRequestException)
    await bad(c.createStream(me, { sourceUrl: 42 } as never))
    await bad(c.createStream(me, { sourceUrl: 'http://example.com/a.png' }))
    await bad(c.sendAnswer(me, 'strm_1', { answer: 'sdp', sessionId: 's' } as never))
    await bad(c.sendIce(me, 'strm_1', { candidate: 'c', sdpMid: '0', sdpMLineIndex: '0' } as never))
    await bad(c.sendTalk(me, 'strm_1', { text: 'x'.repeat(20_001), voiceId: 'v', sessionId: 's' }))
    await bad(c.sendTalk(me, 'strm_1', { voiceId: 'v', sessionId: 's' } as never))
    await bad(c.closeStream(me, 'strm_1', {} as never))
    expect(Object.values(service).every((f) => f.mock.calls.length === 0)).toBe(true)
  })

  it('refuses a stream id that would reach another D-ID path', async () => {
    const { c, service } = await setup(['strm_AbC-1.x='])
    for (const id of ['../../clips/x', '..', 'a?b', 'a%2Fb', 'a b'])
      await expect(c.closeStream(me, id, { sessionId: 's' })).rejects.toBeInstanceOf(
        BadRequestException
      )
    expect(service.closeStream).not.toHaveBeenCalled()
    await c.closeStream(me, 'strm_AbC-1.x=', { sessionId: 's' })
    expect(service.closeStream).toHaveBeenCalledTimes(1)
  })

  it('forwards a well-formed request, including an end-of-candidates signal', async () => {
    const { c, service } = await setup()
    await c.sendIce(me, 'strm_1', { candidate: '', sdpMid: '0', sdpMLineIndex: 0, sessionId: 's' })
    expect(service.sendIceCandidate).toHaveBeenCalledWith('strm_1', '', '0', 0, 's')
    await c.sendTalk(me, 'strm_1', { text: 'Hello', voiceId: 'en-GB-RyanNeural', sessionId: 's' })
    expect(service.sendTalk).toHaveBeenCalledWith('strm_1', 'Hello', 'en-GB-RyanNeural', 's')
  })
})

describe('DidController streams belong to who opened them', () => {
  it('lets the opener use a new stream and nobody else', async () => {
    const { c, service } = await setup([])
    await c.createStream(me, { sourceUrl: 'https://example.com/a.png' })
    await c.sendTalk(me, 'strm_new', { text: 'Hi', voiceId: 'v', sessionId: 's' })
    await expect(c.closeStream(other, 'strm_new', { sessionId: 's' })).rejects.toBeInstanceOf(
      NotFoundException
    )
    expect(service.closeStream).not.toHaveBeenCalled()
  })

  it('limits how many streams a learner opens a minute', async () => {
    const { c } = await setup([])
    for (let i = 0; i < 5; i++) await c.createStream(me, { sourceUrl: 'https://example.com/a.png' })
    await expect(
      c.createStream(me, { sourceUrl: 'https://example.com/a.png' })
    ).rejects.toMatchObject({ status: 429 })
    await expect(
      c.createStream(other, { sourceUrl: 'https://example.com/a.png' })
    ).resolves.toBeDefined()
  })
})
