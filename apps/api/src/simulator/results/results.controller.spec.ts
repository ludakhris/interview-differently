import { MemoryLtiStore } from '../../lti/lti-store'
import { ResultsController } from './results.controller'

function setup(aiFeedback: unknown = null) {
  const results = {
    createAttempt: jest.fn(async (d: object) => d),
    getById: jest.fn(async () => ({ id: 'r1', userId: 'u1', aiFeedback })),
    getOrGenerateAiFeedback: jest.fn(async () => ({ dimensions: [] })),
  }
  const ctrl = new ResultsController(results as never, {} as never, new MemoryLtiStore())
  return { ctrl, results }
}
const lti = (sub = 'u1') => ({ userId: sub, lti: { ref: 'S1' } }) as never
const user = (id = 'u1') => ({ userId: id }) as never
const body = { scenarioId: 'S1', track: 't' } as never

describe('ResultsController', () => {
  it('rate limits createAttempt to 20 a minute per learner, launched or signed in', async () => {
    for (const who of [lti, user]) {
      const { ctrl } = setup()
      for (let i = 0; i < 20; i++) await ctrl.createAttempt(who(), body)
      await expect(ctrl.createAttempt(who(), body)).rejects.toMatchObject({ status: 429 })
      await expect(ctrl.createAttempt(who('u2'), body)).resolves.toBeDefined()
    }
  })

  it('caps the AI feedback a learner can have written in a day, but not reading it back', async () => {
    const { ctrl } = setup()
    for (let i = 0; i < 100; i++) await ctrl.getAiFeedback(user(), 'r1')
    await expect(ctrl.getAiFeedback(user(), 'r1')).rejects.toMatchObject({ status: 429 })

    const written = setup({ dimensions: [] })
    for (let i = 0; i < 150; i++) await written.ctrl.getAiFeedback(user(), 'r1')
  })
})
