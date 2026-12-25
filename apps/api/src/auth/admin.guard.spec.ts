import { AdminGuard, LEGACY_GRANT_CUTOFF } from './admin.guard'

function setup(granted: string[] | null) {
  const clerk = {
    verifyBearerToken: jest.fn(async () => 'u1'),
    getRole: jest.fn(async () => 'institution-admin'),
    getAdminInstitutions: jest.fn(async () => granted),
  }
  const prisma = {
    membership: { findMany: jest.fn(async () => [{ institutionId: 'i1' }]) },
  }
  const reflector = { get: jest.fn(() => true) }
  const guard = new AdminGuard(clerk as never, reflector as never, prisma as never)
  const request: { headers: Record<string, string>; institutionIds?: string[] } = {
    headers: { authorization: 'Bearer t' },
  }
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
    getHandler: () => () => undefined,
  }
  return { guard, prisma, request, context: context as never }
}

describe('AdminGuard scope of an institution-admin', () => {
  it('covers only the institutions it was promoted for', async () => {
    const { guard, prisma, request, context } = setup(['i1'])
    await guard.canActivate(context)
    expect(prisma.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { userId: 'u1', institutionId: { in: ['i1'] } } })
    )
    expect(request.institutionIds).toEqual(['i1'])
  })

  it('covers only institutions joined before the cutoff when no list was recorded', async () => {
    const { guard, prisma, context } = setup(null)
    await guard.canActivate(context)
    expect(prisma.membership.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId: 'u1', createdAt: { lt: LEGACY_GRANT_CUTOFF } },
      })
    )
  })
})
