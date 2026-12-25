import { Injectable, Logger } from '@nestjs/common'
import { createClerkClient, verifyToken, type ClerkClient, type User } from '@clerk/backend'
import { isLearnOrigin } from './learn-origin'

/** Which Clerk instance issued a user id: Interview Differently or LearnDifferently. */
export type UserSource = 'interview' | 'learn'

/**
 * Thin wrapper around the Clerk backend SDK.
 *
 * Provides:
 *   - verifyBearerToken(token) — validates a JWT and returns the Clerk userId
 *   - isAdmin(userId)         — checks publicMetadata.role on the Clerk user
 *
 * The API has historically had no server-side auth (every endpoint trusted
 * userIds passed in URLs/bodies). This service is the entry point for
 * tightening that — start with new endpoints, retrofit the rest later.
 */
@Injectable()
export class ClerkService {
  private readonly logger = new Logger(ClerkService.name)
  private readonly client: ClerkClient | null
  private readonly secretKey: string | null
  // LearnDifferently has its own Clerk instance (#46). Its tokens are only
  // accepted by verifyLearnToken, never by verifyBearerToken.
  private readonly learnClient: ClerkClient | null
  private readonly learnSecretKey: string | null

  constructor() {
    this.secretKey = process.env.CLERK_SECRET_KEY ?? null
    if (!this.secretKey) {
      this.client = null
      this.logger.warn('CLERK_SECRET_KEY not set — auth checks will reject all requests')
    } else {
      this.client = createClerkClient({ secretKey: this.secretKey })
    }
    this.learnSecretKey = process.env.LEARN_CLERK_SECRET_KEY ?? null
    this.learnClient = this.learnSecretKey
      ? createClerkClient({ secretKey: this.learnSecretKey })
      : null
  }

  private clientFor(source: UserSource): ClerkClient | null {
    return source === 'learn' ? this.learnClient : this.client
  }

  /** Returns the Clerk userId from a Bearer JWT, or null if invalid/expired/missing key. */
  async verifyBearerToken(token: string): Promise<string | null> {
    if (!this.secretKey) return null
    try {
      const payload = await verifyToken(token, { secretKey: this.secretKey })
      return payload.sub ?? null
    } catch (err) {
      this.logger.debug(
        `Token verification failed: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /**
   * Returns the Clerk userId from a LearnDifferently Bearer JWT, or null if it
   * is invalid, expired, not issued by that instance, or from an unknown origin.
   */
  async verifyLearnToken(token: string): Promise<string | null> {
    if (!this.learnSecretKey) return null
    try {
      const payload = await verifyToken(token, { secretKey: this.learnSecretKey })
      if (payload.azp && !isLearnOrigin(payload.azp)) return null
      return payload.sub ?? null
    } catch (err) {
      this.logger.debug(
        `Learn token verification failed: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /** True if the user's Clerk publicMetadata.role === 'admin'. Same flag the builder uses. */
  async isAdmin(userId: string): Promise<boolean> {
    return (await this.getRole(userId)) === 'admin'
  }

  /**
   * Returns the user's `publicMetadata.role`, or null if not set.
   * Known roles today: 'admin' (full platform admin), 'institution-admin'
   * (manages a single institution's cohorts and analytics).
   */
  async getRole(userId: string, source: UserSource = 'interview'): Promise<string | null> {
    const client = this.clientFor(source)
    if (!client) return null
    try {
      const user = await client.users.getUser(userId)
      const role = (user.publicMetadata as { role?: string } | null)?.role
      return role ?? null
    } catch (err) {
      this.logger.warn(
        `Failed to fetch Clerk user ${userId}: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /**
   * Fetches the primary email + display name for a user from Clerk.
   * Used by the User mirror table to cache contact info for analytics.
   */
  async getUserProfile(
    userId: string,
    source: UserSource = 'interview'
  ): Promise<{ email: string | null; displayName: string | null } | null> {
    const client = this.clientFor(source)
    if (!client) return null
    try {
      const user = await client.users.getUser(userId)
      const primary = user.primaryEmailAddressId
        ? user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)
        : user.emailAddresses[0]
      const displayName = [user.firstName, user.lastName].filter(Boolean).join(' ') || null
      return { email: primary?.emailAddress ?? null, displayName }
    } catch (err) {
      this.logger.warn(
        `Failed to fetch Clerk profile ${userId}: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /**
   * The person's primary email, only when Clerk has verified it (null otherwise, or when Clerk cannot be reached).
   * Used to claim an invitation: an unverified address proves nothing about who owns it.
   */
  async getVerifiedEmail(userId: string, source: UserSource = 'learn'): Promise<string | null> {
    const client = this.clientFor(source)
    if (!client) return null
    try {
      const user = await client.users.getUser(userId)
      const primary = user.primaryEmailAddressId
        ? user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)
        : user.emailAddresses[0]
      return primary?.verification?.status === 'verified'
        ? primary.emailAddress.trim().toLowerCase()
        : null
    } catch (err) {
      this.logger.warn(
        `Failed to fetch Clerk email ${userId}: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /**
   * Roles for many users at once (cohort member lists). Missing users map
   * to null. Clerk caps `userId` filters at 100 per call, so we page.
   */
  async getRoles(userIds: string[]): Promise<Map<string, string | null>> {
    const out = new Map<string, string | null>(userIds.map((id) => [id, null]))
    if (!this.client || userIds.length === 0) return out
    try {
      for (let i = 0; i < userIds.length; i += 100) {
        const page = await this.client.users.getUserList({
          userId: userIds.slice(i, i + 100),
          limit: 100,
        })
        for (const u of page.data) {
          out.set(u.id, (u.publicMetadata as { role?: string } | null)?.role ?? null)
        }
      }
    } catch (err) {
      this.logger.warn(
        `Failed to batch-fetch Clerk roles: ${err instanceof Error ? err.message : 'unknown'}`
      )
    }
    return out
  }

  /**
   * Sets (or clears, with null) `publicMetadata.role`. Other metadata keys
   * are preserved — Clerk merges publicMetadata on update.
   */
  async setRole(
    userId: string,
    role: string | null,
    source: UserSource = 'interview'
  ): Promise<void> {
    const client = this.clientFor(source)
    if (!client) throw new Error('Clerk secret key not set')
    await client.users.updateUserMetadata(userId, { publicMetadata: { role } })
  }

  /**
   * The institutions an institution-admin was given when promoted (`publicMetadata.adminInstitutionIds`), or
   * null when none were recorded (someone promoted before the list was kept) or Clerk cannot be reached.
   */
  async getAdminInstitutions(userId: string): Promise<string[] | null> {
    const client = this.clientFor('interview')
    if (!client) return null
    try {
      const user = await client.users.getUser(userId)
      const ids = (user.publicMetadata as { adminInstitutionIds?: unknown } | null)
        ?.adminInstitutionIds
      return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : null
    } catch (err) {
      this.logger.warn(
        `Failed to fetch Clerk user ${userId}: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /** Records the institutions an institution-admin may manage (null clears it). Other metadata is kept. */
  async setAdminInstitutions(userId: string, institutionIds: string[] | null): Promise<void> {
    const client = this.clientFor('interview')
    if (!client) throw new Error('Clerk secret key not set')
    await client.users.updateUserMetadata(userId, {
      publicMetadata: { adminInstitutionIds: institutionIds },
    })
  }

  /** One user as the admin tool shows it, or null if Clerk does not know them. */
  async getUserSummary(
    userId: string,
    source: UserSource = 'interview'
  ): Promise<ClerkUserSummary | null> {
    const client = this.clientFor(source)
    if (!client) return null
    try {
      return toSummary(await client.users.getUser(userId))
    } catch (err) {
      this.logger.warn(
        `Failed to fetch Clerk user ${userId}: ${err instanceof Error ? err.message : 'unknown'}`
      )
      return null
    }
  }

  /**
   * Finds users by email, name or username (Clerk's own `query` match),
   * newest first. An empty query lists the most recent sign-ups.
   */
  async searchUsers(
    query: string,
    source: UserSource = 'interview',
    limit = 20
  ): Promise<ClerkUserSummary[]> {
    const client = this.clientFor(source)
    if (!client) throw new Error('Clerk secret key not set')
    const page = await client.users.getUserList({
      query: query || undefined,
      limit,
      orderBy: '-created_at',
    })
    return page.data.map(toSummary)
  }
}

/** A Clerk user reduced to what the admin tool needs. */
export interface ClerkUserSummary {
  id: string
  email: string | null
  displayName: string | null
  role: string | null
}

function toSummary(user: User): ClerkUserSummary {
  const primary = user.primaryEmailAddressId
    ? user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId)
    : user.emailAddresses[0]
  return {
    id: user.id,
    email: primary?.emailAddress ?? null,
    displayName: [user.firstName, user.lastName].filter(Boolean).join(' ') || null,
    role: (user.publicMetadata as { role?: string } | null)?.role ?? null,
  }
}
