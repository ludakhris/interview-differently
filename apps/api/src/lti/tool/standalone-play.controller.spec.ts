import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { MemoryLtiStore } from '../lti-store'
import { StandalonePlayController } from './standalone-play.controller'

function setup(visible = true, finished = false) {
  const play = {
    view: jest.fn(async () => ({ node: 'n1' })),
    choose: jest.fn(async () => ({ ok: true })),
    record: jest.fn(async () => 'r1'),
    finishedRun: jest.fn(async () =>
      finished ? { choices: { d1: 'a' }, quant: {}, sql: {}, hints: [] } : null
    ),
  }
  const prisma = {
    scenario: {
      findFirst: jest.fn(async () => (visible ? { scenarioId: 'S1' } : null)),
      findUnique: jest.fn(async () => ({
        scenarioId: 'S1',
        data: {
          title: 'T',
          nodes: [
            { nodeId: 'd1', type: 'decision', choices: [{ id: 'a', qualitySignals: [{ x: 1 }] }] },
            { nodeId: 'd2', type: 'decision', choices: [{ id: 'b', qualitySignals: [{ x: 2 }] }] },
          ],
        },
      })),
    },
    simulationResult: {
      findUnique: jest.fn(async () => ({ id: 'r1', overallScore: 70, dimensionScores: [] })),
    },
  }
  const c = new StandalonePlayController(play as never, prisma as never, new MemoryLtiStore())
  return { c, play, prisma }
}
const me = { userId: 'u1' } as never
const other = { userId: 'u2' } as never

describe('StandalonePlayController', () => {
  it('starts a play only of a scenario the learner may see', async () => {
    const { c, prisma } = setup(false)
    await expect(c.start(me, { scenarioId: 'S1' })).rejects.toBeInstanceOf(NotFoundException)
    expect(prisma.scenario.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ scenarioId: 'S1', status: 'published' }),
      })
    )
  })

  it('keeps each play to the learner who started it', async () => {
    const { c, play } = setup()
    const { playId } = await c.start(me, { scenarioId: 'S1' })
    await c.choice(me, playId, { nodeId: 'n1', choiceId: 'a' })
    expect(play.choose).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'u1', ref: 'S1', jti: `me:${playId}` }),
      'n1',
      'a'
    )
    await expect(c.choice(other, playId, { nodeId: 'n1', choiceId: 'a' })).rejects.toBeInstanceOf(
      NotFoundException
    )
    await expect(c.complete(other, playId)).rejects.toBeInstanceOf(NotFoundException)
    await expect(c.view(me, 'nope')).rejects.toBeInstanceOf(NotFoundException)
  })

  it('stores the result through the server-graded play', async () => {
    const { c, play } = setup()
    const { playId } = await c.start(me, { scenarioId: 'S1' })
    await expect(c.complete(me, playId)).resolves.toMatchObject({ id: 'r1', overallScore: 70 })
    expect(play.record).toHaveBeenCalled()
  })

  it('hands over the review only once the play is finished, keys only where answered', async () => {
    const open = setup(true, false)
    const a = await open.c.start(me, { scenarioId: 'S1' })
    await expect(open.c.review(me, a.playId)).rejects.toBeInstanceOf(ForbiddenException)

    const done = setup(true, true)
    const b = await done.c.start(me, { scenarioId: 'S1' })
    const out = (await done.c.review(me, b.playId)) as unknown as {
      scenario: { scenarioId: string; nodes: { choices: { qualitySignals?: unknown }[] }[] }
      run: object
    }
    expect(out.scenario.scenarioId).toBe('S1')
    expect(out.run).toMatchObject({ choices: { d1: 'a' } })
    // the key stays only on the node the learner answered
    expect(out.scenario.nodes[0].choices[0].qualitySignals).toBeDefined()
    expect(out.scenario.nodes[1].choices[0].qualitySignals).not.toEqual([{ x: 2 }])
  })
})
