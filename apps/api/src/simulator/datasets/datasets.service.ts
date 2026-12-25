import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common'
import { createHash } from 'crypto'
import { PrismaService } from '../../prisma/prisma.service'
import { ClerkService } from '../../auth/clerk.service'
import { adminInstitutionIds } from '../../auth/admin-scope'
import { sqlDatasetSlugs } from '../../lti/tool/lti-session'
import { HEADROOM_MB, SqlRunnerService, type SchemaTable } from '../sql-runner/sql-runner.service'

export interface DatasetInput {
  slug: string
  name: string
  description?: string | null
  setupSql: string
  /** Owner. Only read on create; null = platform-wide. */
  institutionId?: string | null
}

/** Prisma `where` narrowing content to what an admin may see (undefined = everything). */
export type ContentWhere =
  { OR: [{ institutionId: null }, { institutionId: { in: string[] } }] } | undefined

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SLUG_MAX = 200
const NAME_MAX = 500
const DESCRIPTION_MAX = 20_000

/**
 * Datasets for the SQL sandbox (#25).
 *
 * Saving a dataset runs its setup script through PGlite first — a script
 * that doesn't execute cleanly is rejected, and the resulting schema is
 * stored as `schemaSummary` so the sandbox's schema browser doesn't have to
 * rebuild the database just to list tables.
 */
@Injectable()
export class DatasetsService {
  constructor(
    private prisma: PrismaService,
    private clerk: ClerkService,
    private runner: SqlRunnerService
  ) {}

  // ── Admin ────────────────────────────────────────────────────────────────

  async list(where: ContentWhere) {
    const rows = await this.prisma.dataset.findMany({
      where,
      orderBy: { name: 'asc' },
      include: { _count: { select: { cohorts: true } }, institution: { select: { name: true } } },
    })
    return rows.map((d) => ({
      id: d.id,
      slug: d.slug,
      name: d.name,
      description: d.description,
      dialect: d.dialect,
      schemaSummary: d.schemaSummary as unknown as SchemaTable[],
      institutionId: d.institutionId,
      institutionName: d.institution?.name ?? null,
      cohortCount: d._count.cohorts,
      updatedAt: d.updatedAt,
    }))
  }

  async get(id: string) {
    const d = await this.prisma.dataset.findUnique({
      where: { id },
      include: { cohorts: { select: { cohortId: true } }, institution: { select: { name: true } } },
    })
    if (!d) throw new NotFoundException(`Dataset ${id} not found`)
    return {
      ...d,
      institutionName: d.institution?.name ?? null,
      cohortIds: d.cohorts.map((c) => c.cohortId),
      cohorts: undefined,
      institution: undefined,
    }
  }

  /** Runs the script and returns the schema — used by the admin "Validate" button. Throws 400 on SQL error. */
  async validate(setupSql: string): Promise<SchemaTable[]> {
    if (typeof setupSql !== 'string' || !setupSql.trim())
      throw new BadRequestException('setupSql is required')
    let schema: SchemaTable[]
    try {
      schema = await this.runner.introspect(setupSql)
    } catch (err) {
      throw new BadRequestException(`Setup SQL failed: ${(err as Error).message}`)
    }
    // It must also load in a grading process with room for queries, or every answer graded on it would fail (#92).
    const fit = await this.runner.measure(setupSql)
    if (!fit.ok)
      throw new BadRequestException(`The dataset would not load for grading: ${fit.error}`)
    if (fit.peakMb !== null && fit.peakMb > fit.limitMb - HEADROOM_MB)
      throw new BadRequestException(
        `The dataset is too large to grade on: it needs about ${Math.round(fit.peakMb)} MB, and grading allows ${fit.limitMb - HEADROOM_MB} MB. Make it smaller.`
      )
    return schema
  }

  async create(input: DatasetInput, institutionId: string | null) {
    const data = await this.prepare(input)
    try {
      return await this.prisma.dataset.create({ data: { ...data, institutionId } })
    } catch (err) {
      if ((err as { code?: string }).code === 'P2002') {
        throw new ConflictException(`Slug "${data.slug}" is already in use`)
      }
      throw err
    }
  }

  async update(id: string, input: DatasetInput) {
    const data = await this.prepare(input)
    try {
      return await this.prisma.dataset.update({ where: { id }, data })
    } catch (err) {
      const code = (err as { code?: string }).code
      if (code === 'P2025') throw new NotFoundException(`Dataset ${id} not found`)
      if (code === 'P2002') throw new ConflictException(`Slug "${data.slug}" is already in use`)
      throw err
    }
  }

  async remove(id: string): Promise<void> {
    try {
      await this.prisma.dataset.delete({ where: { id } })
    } catch (err) {
      if ((err as { code?: string }).code === 'P2025')
        throw new NotFoundException(`Dataset ${id} not found`)
      throw err
    }
  }

  /**
   * Replaces the set of cohorts that can open this dataset. With
   * `withinInstitutions`, only assignments in those institutions are
   * touched — an institution-admin assigning a platform dataset must not
   * disturb another institution's cohorts.
   */
  async setCohorts(
    id: string,
    cohortIds: string[],
    withinInstitutions: string[] | null
  ): Promise<void> {
    if (!Array.isArray(cohortIds) || !cohortIds.every((c) => typeof c === 'string'))
      throw new BadRequestException('cohortIds must be a list of cohort ids')
    await this.get(id)
    if (withinInstitutions) {
      const allowed = await this.prisma.cohort.count({
        where: { id: { in: cohortIds }, institutionId: { in: withinInstitutions } },
      })
      if (allowed !== new Set(cohortIds).size)
        throw new ForbiddenException('Cohort outside your institutions')
    }
    await this.prisma.$transaction([
      this.prisma.cohortDataset.deleteMany({
        where: {
          datasetId: id,
          ...(withinInstitutions ? { cohort: { institutionId: { in: withinInstitutions } } } : {}),
        },
      }),
      this.prisma.cohortDataset.createMany({
        data: cohortIds.map((cohortId) => ({ cohortId, datasetId: id })),
        skipDuplicates: true,
      }),
    ])
  }

  /** Cohorts for the assignment picker — every institution, or just the admin's. */
  async cohortOptions(onlyInstitutions: string[] | null) {
    const rows = await this.prisma.cohort.findMany({
      where: onlyInstitutions ? { institutionId: { in: onlyInstitutions } } : undefined,
      orderBy: [{ institution: { name: 'asc' } }, { name: 'asc' }],
      include: { institution: { select: { name: true } } },
    })
    return rows.map((c) => ({
      id: c.id,
      name: c.name,
      institutionId: c.institutionId,
      institutionName: c.institution.name,
    }))
  }

  private async prepare(input: DatasetInput) {
    const slug = typeof input.slug === 'string' ? input.slug.trim() : ''
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    if (!slug || slug.length > SLUG_MAX || !SLUG_RE.test(slug))
      throw new BadRequestException('slug must be lowercase letters, digits and hyphens')
    if (!name) throw new BadRequestException('name is required')
    if (name.length > NAME_MAX)
      throw new BadRequestException(`name can be at most ${NAME_MAX} characters`)
    if (
      input.description != null &&
      (typeof input.description !== 'string' || input.description.length > DESCRIPTION_MAX)
    )
      throw new BadRequestException(`description can be at most ${DESCRIPTION_MAX} characters`)
    const schemaSummary = await this.validate(input.setupSql)
    return {
      slug,
      name,
      description: input.description?.trim() || null,
      setupSql: input.setupSql,
      setupHash: createHash('sha256').update(input.setupSql).digest('hex'),
      schemaSummary: schemaSummary as unknown as object[],
    }
  }

  // ── Student ──────────────────────────────────────────────────────────────

  /**
   * Datasets visible to a user: all of them for admins, platform + own
   * institutions' for institution-admins, otherwise those assigned to one
   * of their cohorts that also has the sandbox tool enabled.
   */
  async listForUser(userId: string) {
    const role = await this.clerk.getRole(userId)
    const managed =
      role === 'institution-admin' ? await adminInstitutionIds(this.clerk, this.prisma, userId) : []
    const rows = await this.prisma.dataset.findMany({
      where:
        role === 'admin'
          ? {}
          : role === 'institution-admin'
            ? { OR: [{ institutionId: null }, { institutionId: { in: managed } }] }
            : { cohorts: { some: { cohort: this.sandboxCohortFor(userId) } } },
      orderBy: { name: 'asc' },
      select: {
        id: true,
        slug: true,
        name: true,
        description: true,
        dialect: true,
        schemaSummary: true,
      },
    })
    return rows
  }

  /**
   * Full dataset for a signed-in user. Allowed when the user is an admin, a
   * member of a cohort with the sandbox on and this dataset assigned, or the
   * dataset is referenced by an `sql` node in a published scenario — a
   * simulation player needs the script regardless of cohort tooling.
   */
  async getForUser(userId: string, slug: string) {
    const d = await this.prisma.dataset.findUnique({ where: { slug } })
    if (!d) throw new NotFoundException(`Dataset ${slug} not found`)
    const role = await this.clerk.getRole(userId)
    if (role === 'admin') return d
    if (role === 'institution-admin') {
      if (d.institutionId === null) return d
      const managed = await adminInstitutionIds(this.clerk, this.prisma, userId)
      if (managed.includes(d.institutionId)) return d
    }
    const viaCohort = await this.prisma.cohortDataset.count({
      where: { datasetId: d.id, cohort: this.sandboxCohortFor(userId) },
    })
    if (viaCohort > 0) return d
    if (await this.referencedByPublishedScenario(slug)) return d
    throw new NotFoundException(`Dataset ${slug} not found`)
  }

  /**
   * Full dataset for an LTI session: only one that an `sql` node of the launched (published)
   * scenario uses. Anything else is a 404, whatever cohort or owner the dataset has.
   */
  async getForLti(ref: string, slug: string) {
    const row = await this.prisma.scenario.findUnique({ where: { scenarioId: ref } })
    if (!row || row.status !== 'published' || !sqlDatasetSlugs(row.data).includes(slug))
      throw new NotFoundException(`Dataset ${slug} not found`)
    const d = await this.prisma.dataset.findUnique({ where: { slug } })
    if (!d) throw new NotFoundException(`Dataset ${slug} not found`)
    return d
  }

  private async referencedByPublishedScenario(slug: string): Promise<boolean> {
    const rows = await this.prisma.scenario.findMany({
      where: { status: 'published' },
      select: { data: true },
    })
    return rows.some((r) => {
      const nodes =
        (r.data as { nodes?: { type?: string; sql?: { datasetSlug?: string } }[] }).nodes ?? []
      return nodes.some((n) => n.type === 'sql' && n.sql?.datasetSlug === slug)
    })
  }

  /** Prisma filter: a cohort the user belongs to with 'sql-sandbox' switched on. */
  private sandboxCohortFor(userId: string) {
    return {
      memberships: { some: { userId } },
      tools: { some: { toolKey: 'sql-sandbox', enabled: true } },
    }
  }
}
