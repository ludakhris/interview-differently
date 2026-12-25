import type { PrismaService } from '../prisma/prisma.service'
import type { ClerkService } from './clerk.service'

/**
 * When institution-admins began to carry the list of institutions they were promoted for. One promoted
 * earlier, with no list, manages the institutions it had joined before this time; promoting it again
 * (Admin → Users) records the list.
 */
export const LEGACY_GRANT_CUTOFF = new Date('2026-12-26T00:00:00Z')

/**
 * The institutions an institution-admin manages: those it was promoted for and still belongs to. Joining
 * another institution later, as a learner, does not add it. Every check of an institution-admin's reach uses
 * this, so the rule is the same everywhere.
 */
export async function adminInstitutionIds(
  clerk: Pick<ClerkService, 'getAdminInstitutions'>,
  prisma: Pick<PrismaService, 'membership'>,
  userId: string
): Promise<string[]> {
  const granted = await clerk.getAdminInstitutions(userId)
  const memberships = await prisma.membership.findMany({
    where: {
      userId,
      ...(granted
        ? { institutionId: { in: granted } }
        : { createdAt: { lt: LEGACY_GRANT_CUTOFF } }),
    },
    select: { institutionId: true },
    distinct: ['institutionId'],
  })
  return memberships.map((m) => m.institutionId)
}
