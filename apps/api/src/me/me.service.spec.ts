import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { MeService } from './me.service'

describe('MeService.join input checks', () => {
  it.each([
    ['a number joinKey', { joinKey: 123 }],
    ['an object institutionId', { institutionId: { not: 'x' } }],
    ['an over-long joinKey', { joinKey: 'k'.repeat(201) }],
  ])('refuses %s with a 400 before touching data', async (_n, body) => {
    const prisma = { user: { upsert: jest.fn() }, membership: { create: jest.fn() } }
    const clerk = { getUserProfile: jest.fn() }
    const svc = new MeService(prisma as never, clerk as never)
    await expect(svc.join('u1', body as never)).rejects.toBeInstanceOf(BadRequestException)
    expect(clerk.getUserProfile).not.toHaveBeenCalled()
    expect(prisma.membership.create).not.toHaveBeenCalled()
  })
})

describe('MeService.join by institution id', () => {
  function setup(verifiedEmail: string | null, emailDomain: string | null) {
    const prisma = {
      user: { upsert: jest.fn(async () => ({ id: 'u1', email: null, displayName: null })) },
      institution: { findUnique: jest.fn(async () => ({ id: 'i1', emailDomain })) },
      membership: { create: jest.fn(async () => ({ id: 'm1' })) },
    }
    const clerk = {
      getUserProfile: jest.fn(async () => null),
      getVerifiedEmail: jest.fn(async () => verifiedEmail),
    }
    return { prisma, svc: new MeService(prisma as never, clerk as never) }
  }

  it.each([
    ['an email at another domain', 'a@other.edu', 'state.edu'],
    ['no verified email', null, 'state.edu'],
    ['an institution with no email domain', 'a@state.edu', null],
  ])('refuses %s with a 403 and adds no membership', async (_n, email, domain) => {
    const { prisma, svc } = setup(email, domain)
    await expect(svc.join('u1', { institutionId: 'i1' })).rejects.toBeInstanceOf(ForbiddenException)
    expect(prisma.membership.create).not.toHaveBeenCalled()
  })

  it('lets in a verified email at the domain or a subdomain of it', async () => {
    const { prisma, svc } = setup('a@cs.state.edu', 'State.edu')
    await expect(svc.join('u1', { institutionId: 'i1' })).resolves.toMatchObject({
      institutionId: 'i1',
    })
    expect(prisma.membership.create).toHaveBeenCalled()
  })
})
