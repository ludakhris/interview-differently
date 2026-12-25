import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { ClerkService, type UserSource } from '../auth/clerk.service'

export interface CohortInput {
  name: string
  joinKey?: string | null
}

export interface AddMemberInput {
  /** Add by Clerk userId (preferred — exact match) */
  userId?: string
  /** Or by email — must already exist in the User mirror table */
  email?: string
}

const TEXT_MAX = 254

/** Optional text from a request body (null/undefined allowed), at most TEXT_MAX characters, or a 400. */
function optionalText(v: unknown, field: string): string | null | undefined {
  if (v == null) return v as null | undefined
  if (typeof v !== 'string' || v.length > TEXT_MAX)
    throw new BadRequestException(`${field} must be text of at most ${TEXT_MAX} characters`)
  return v
}

@Injectable()
export class CohortsService {
  constructor(
    private prisma: PrismaService,
    private clerk: ClerkService
  ) {}

  async listForInstitution(institutionId: string) {
    await this.assertInstitutionExists(institutionId)
    const rows = await this.prisma.cohort.findMany({
      where: { institutionId },
      orderBy: { name: 'asc' },
      include: { _count: { select: { memberships: true } } },
    })
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      joinKey: c.joinKey,
      createdAt: c.createdAt,
      memberCount: c._count.memberships,
    }))
  }

  async create(institutionId: string, input: CohortInput) {
    const name = optionalText(input.name, 'name')?.trim()
    if (!name) throw new BadRequestException('name is required')
    const joinKey = optionalText(input.joinKey, 'joinKey')?.trim() || null
    await this.assertInstitutionExists(institutionId)
    try {
      return await this.prisma.cohort.create({
        data: { institutionId, name, joinKey },
      })
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException(`Join key "${joinKey}" is already in use`)
      }
      throw err
    }
  }

  async update(cohortId: string, input: Partial<CohortInput>) {
    const data: { name?: string; joinKey?: string | null } = {}
    if (input.name !== undefined) {
      const name = optionalText(input.name, 'name')?.trim()
      if (!name) throw new BadRequestException('name cannot be empty')
      data.name = name
    }
    if (input.joinKey !== undefined) {
      data.joinKey = optionalText(input.joinKey, 'joinKey')?.trim() || null
    }
    try {
      return await this.prisma.cohort.update({ where: { id: cohortId }, data })
    } catch (err) {
      const code = (err as { code?: string }).code
      if (code === 'P2025') throw new NotFoundException(`Cohort ${cohortId} not found`)
      if (code === 'P2002')
        throw new ConflictException(`Join key "${data.joinKey}" is already in use`)
      throw err
    }
  }

  async remove(cohortId: string): Promise<void> {
    try {
      await this.prisma.cohort.delete({ where: { id: cohortId } })
    } catch (err) {
      if ((err as { code?: string }).code === 'P2025') {
        throw new NotFoundException(`Cohort ${cohortId} not found`)
      }
      throw err
    }
  }

  async listMembers(cohortId: string) {
    const cohort = await this.prisma.cohort.findUnique({ where: { id: cohortId } })
    if (!cohort) throw new NotFoundException(`Cohort ${cohortId} not found`)

    const rows = await this.prisma.membership.findMany({
      where: { cohortId },
      orderBy: { createdAt: 'asc' },
      include: { user: true },
    })
    const roles = await this.clerk.getRoles(rows.map((m) => m.userId))
    return rows.map((m) => ({
      membershipId: m.id,
      userId: m.userId,
      email: m.user?.email ?? null,
      displayName: m.user?.displayName ?? null,
      joinedAt: m.createdAt,
      role: roles.get(m.userId) ?? null,
    }))
  }

  /**
   * Promote a cohort member to institution-admin (or demote back to a plain
   * member). Full-admin promotion stays a Clerk-dashboard action on purpose,
   * and a full admin can't be demoted from here either.
   */
  async setMemberRole(userId: string, role: 'institution-admin' | null): Promise<void> {
    if (role !== 'institution-admin' && role !== null) {
      throw new BadRequestException("role must be 'institution-admin' or null")
    }
    const current = await this.clerk.getRole(userId)
    if (current === 'admin') throw new BadRequestException('Full admins are managed in Clerk')
    const memberships = await this.prisma.membership.findMany({
      where: { userId },
      select: { institutionId: true },
      distinct: ['institutionId'],
    })
    if (memberships.length === 0)
      throw new BadRequestException('User is not a member of any institution')
    // The promotion covers the institutions the person belongs to now; joining another later (as a learner)
    // does not make them its admin.
    await this.clerk.setAdminInstitutions(
      userId,
      role ? memberships.map((m) => m.institutionId) : null
    )
    await this.clerk.setRole(userId, role)
  }

  /**
   * Add a member to a cohort. Lookup priority:
   *   1. userId (exact Clerk id) — caller knows the user
   *   2. email — must already exist in the User mirror table
   *
   * If the user has no User row yet, we attempt to backfill from Clerk
   * (when userId is supplied). For email-only lookups we require the user
   * to have signed in once — telling the admin "user not found, ask them
   * to sign in first" is clearer than silently failing later.
   */
  async addMember(cohortId: string, input: AddMemberInput) {
    optionalText(input.userId, 'userId')
    optionalText(input.email, 'email')
    const cohort = await this.prisma.cohort.findUnique({ where: { id: cohortId } })
    if (!cohort) throw new NotFoundException(`Cohort ${cohortId} not found`)

    // A cohort with a course is a LearnDifferently cohort: its members come from
    // the LearnDifferently Clerk instance, everyone else's from Interview Differently.
    const source: UserSource = cohort.courseId ? 'learn' : 'interview'

    let userId: string | null = null
    if (input.userId) {
      userId = input.userId
      // Backfill the User mirror from Clerk if missing.
      await this.upsertUserFromClerk(userId, source)
    } else if (input.email) {
      const trimmed = input.email.trim().toLowerCase()
      const user = await this.prisma.user.findUnique({
        where: { email_source: { email: trimmed, source } },
      })
      if (!user) {
        throw new NotFoundException(
          `No user with email "${trimmed}" has signed in yet. Ask them to sign in once, then re-add them.`
        )
      }
      userId = user.id
    } else {
      throw new BadRequestException('Provide either userId or email')
    }

    try {
      const membership = await this.prisma.membership.create({
        data: { userId, institutionId: cohort.institutionId, cohortId },
      })
      return { membershipId: membership.id, userId }
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException('User is already in this cohort')
      }
      throw err
    }
  }

  async removeMember(cohortId: string, membershipId: string): Promise<void> {
    const m = await this.prisma.membership.findUnique({ where: { id: membershipId } })
    if (!m || m.cohortId !== cohortId) {
      throw new NotFoundException(`Membership ${membershipId} not found in cohort ${cohortId}`)
    }
    await this.prisma.membership.delete({ where: { id: membershipId } })
  }

  // ── helpers ─────────────────────────────────────────────────────────────

  private async assertInstitutionExists(institutionId: string): Promise<void> {
    const exists = await this.prisma.institution.findUnique({ where: { id: institutionId } })
    if (!exists) throw new NotFoundException(`Institution ${institutionId} not found`)
  }

  /**
   * Ensures a User row exists for the Clerk id. If missing, fetches the
   * profile from Clerk and inserts. Failures here aren't fatal — the
   * Membership can be created with just the userId; we just won't have
   * the email/name cached for analytics.
   */
  private async upsertUserFromClerk(userId: string, source: UserSource): Promise<void> {
    const existing = await this.prisma.user.findUnique({ where: { id: userId } })
    if (existing) return
    const profile = await this.clerk.getUserProfile(userId, source)
    await this.prisma.user.create({
      data: {
        id: userId,
        source,
        email: profile?.email ?? null,
        displayName: profile?.displayName ?? null,
      },
    })
  }
}
