/**
 * DTOs other modules and the UI receive. Never a Prisma model.
 *
 * Organisation ids (org unit, designation, grade, cost centre, location, legal
 * entity) are carried as opaque strings. Resolving them to names is the
 * organisation module's job — this module must not join to its tables.
 */
import type {
  AffiliationStatus,
  AffiliationType,
  AssignmentChangeReason,
  AssignmentType,
  Cadre,
  EmploymentCategory,
  EmploymentStatus,
} from '@/modules/platform/affiliation/domain/affiliation';

export type {
  AffiliationStatus,
  AffiliationType,
  AssignmentChangeReason,
  AssignmentType,
  Cadre,
  EmploymentCategory,
  EmploymentStatus,
};

export interface AffiliationView {
  readonly id: string;
  readonly personId: string;
  readonly type: AffiliationType;
  readonly employeeNumber: string | null;
  readonly employmentCategory: EmploymentCategory;
  readonly cadre: Cadre;
  readonly startDate: Date;
  readonly endDate: Date | null;
  readonly status: AffiliationStatus;
  readonly isPrimary: boolean;
  readonly legalEntityId: string | null;
}

export interface AssignmentView {
  readonly id: string;
  readonly affiliationId: string;
  readonly orgUnitId: string | null;
  readonly designationId: string | null;
  readonly gradeId: string | null;
  readonly costCenterId: string | null;
  readonly locationId: string | null;
  readonly reportsToAffiliationId: string | null;
  readonly assignmentType: AssignmentType;
  readonly changeReason: AssignmentChangeReason;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
}

export interface EmploymentStatusView {
  readonly id: string;
  readonly affiliationId: string;
  readonly status: EmploymentStatus;
  readonly remarks: string | null;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
}

export interface CreateAffiliationInput {
  readonly personId: string;
  readonly type: AffiliationType;
  readonly employmentCategory: EmploymentCategory;
  readonly cadre: Cadre;
  readonly startDate: Date;
  readonly endDate?: Date | null;
  readonly isPrimary?: boolean;
  readonly legalEntityId?: string | null;
  /** Supplied only when migrating an existing record; otherwise allocated (ASM-21). */
  readonly employeeNumber?: string | null;
  /** The initial employment status. Most joiners start on probation (ASM-16). */
  readonly initialStatus?: EmploymentStatus;
  /** The joining assignment, created alongside the affiliation. */
  readonly initialAssignment?: Omit<CreateAssignmentInput, 'affiliationId' | 'changeReason' | 'effectiveFrom'>;
}

export interface CreateAssignmentInput {
  readonly affiliationId: string;
  readonly orgUnitId?: string | null;
  readonly designationId?: string | null;
  readonly gradeId?: string | null;
  readonly costCenterId?: string | null;
  readonly locationId?: string | null;
  readonly reportsToAffiliationId?: string | null;
  readonly assignmentType: AssignmentType;
  readonly changeReason: AssignmentChangeReason;
  readonly effectiveFrom: Date;
  readonly effectiveTo?: Date | null;
}

export interface ChangeEmploymentStatusInput {
  readonly affiliationId: string;
  readonly status: EmploymentStatus;
  readonly effectiveFrom: Date;
  readonly remarks?: string | null;
}

export interface CloseAffiliationInput {
  readonly affiliationId: string;
  readonly endDate: Date;
  readonly reason?: string | null;
}

export interface ChangeCategoryInput {
  readonly affiliationId: string;
  readonly newCategory: EmploymentCategory;
  readonly effectiveFrom: Date;
  /** Defaults to the outgoing affiliation's type. */
  readonly newType?: AffiliationType;
  readonly newCadre?: Cadre;
  /** Supplied when the university reissues a number on conversion. */
  readonly employeeNumber?: string | null;
  readonly initialStatus?: EmploymentStatus;
}

export interface ReportingChainEntry {
  readonly affiliationId: string;
  readonly designationId: string | null;
  readonly orgUnitId: string | null;
}

export interface ReportingChainView {
  readonly chain: readonly ReportingChainEntry[];
  /** True when the recorded chain loops back on itself and had to be cut short. */
  readonly truncatedByCycle: boolean;
  readonly truncatedByDepth: boolean;
}

export interface AffiliationSearchInput {
  readonly personId?: string;
  readonly cadre?: Cadre;
  readonly employmentCategory?: EmploymentCategory;
  readonly status?: AffiliationStatus;
  readonly orgUnitId?: string;
  readonly page?: number;
  readonly pageSize?: number;
}
