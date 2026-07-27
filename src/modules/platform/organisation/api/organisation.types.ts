/**
 * DTOs other modules and the UI receive. Never a Prisma model.
 *
 * `headAffiliationId` is an opaque id belonging to platform/affiliation.
 * Resolve it to a name through that module's service.
 */
import type { Cadre } from '@/modules/platform/affiliation/api';
import type {
  LocationType,
  MasterStatus,
  OrgUnitChangeReason,
  OrgUnitType,
} from '@/modules/platform/organisation/domain/organisation';

export type { Cadre, LocationType, MasterStatus, OrgUnitChangeReason, OrgUnitType };

export interface LegalEntityView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly registeredName: string | null;
  readonly address: string | null;
  readonly pan: string | null;
  readonly tan: string | null;
  readonly gstin: string | null;
  readonly pfEstablishmentCode: string | null;
  readonly esiCode: string | null;
  readonly status: 'ACTIVE' | 'INACTIVE';
}

export interface OrgUnitView {
  readonly id: string;
  readonly legalEntityId: string;
  readonly parentId: string | null;
  readonly code: string;
  readonly name: string;
  readonly shortName: string | null;
  readonly type: OrgUnitType;
  readonly costCenterId: string | null;
  readonly status: 'ACTIVE' | 'INACTIVE';
}

/** A unit resolved as of a date. Name, parent and head are the historical ones. */
export interface OrgUnitAsOfView extends OrgUnitView {
  readonly asOf: Date;
  readonly headAffiliationId: string | null;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
}

export interface OrgTreeNode {
  readonly unit: OrgUnitAsOfView;
  readonly depth: number;
  /** People assigned to this unit alone, as of the tree's date. */
  readonly headcount: number;
  /** People assigned to this unit and everything beneath it. */
  readonly rollupHeadcount: number;
  readonly children: readonly OrgTreeNode[];
}

export interface OrgUnitHistoryView {
  readonly id: string;
  readonly orgUnitId: string;
  readonly name: string;
  readonly parentId: string | null;
  readonly headAffiliationId: string | null;
  readonly changeReason: OrgUnitChangeReason;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
}

export interface DesignationView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly cadre: Cadre;
  readonly isAcademic: boolean;
  readonly gradeId: string | null;
  readonly approvingAuthorityDesignationId: string | null;
  readonly sortOrder: number;
  readonly status: MasterStatus;
}

export interface GradeView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly level: number;
  readonly payScaleReference: string | null;
  readonly status: MasterStatus;
}

export interface CostCenterView {
  readonly id: string;
  readonly legalEntityId: string;
  readonly code: string;
  readonly name: string;
  readonly status: MasterStatus;
}

export interface LocationView {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly type: LocationType;
  readonly parentId: string | null;
  readonly address: string | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly geofenceRadiusM: number | null;
  readonly status: MasterStatus;
}

/** A `{ id, label }` pair for a picker. The shape every form control needs. */
export interface Choice {
  readonly id: string;
  readonly label: string;
  readonly group?: string;
}

// --- inputs ---------------------------------------------------------------

export interface CreateOrgUnitInput {
  readonly legalEntityId: string;
  readonly parentId?: string | null;
  readonly code: string;
  readonly name: string;
  readonly shortName?: string | null;
  readonly type: OrgUnitType;
  readonly costCenterId?: string | null;
  readonly headAffiliationId?: string | null;
  readonly effectiveFrom?: Date;
}

export interface RenameOrgUnitInput {
  readonly orgUnitId: string;
  readonly name: string;
  readonly shortName?: string | null;
  readonly effectiveFrom: Date;
}

export interface ReparentOrgUnitInput {
  readonly orgUnitId: string;
  readonly newParentId: string | null;
  readonly effectiveFrom: Date;
}

export interface SetUnitHeadInput {
  readonly orgUnitId: string;
  readonly headAffiliationId: string | null;
  readonly effectiveFrom: Date;
}

export interface SetOrgUnitStatusInput {
  readonly orgUnitId: string;
  readonly status: 'ACTIVE' | 'INACTIVE';
}

export interface CreateDesignationInput {
  readonly code: string;
  readonly name: string;
  readonly cadre: Cadre;
  readonly isAcademic?: boolean;
  readonly gradeId?: string | null;
  readonly approvingAuthorityDesignationId?: string | null;
  readonly sortOrder?: number;
}

export interface UpdateDesignationInput {
  readonly designationId: string;
  readonly name?: string;
  readonly cadre?: Cadre;
  readonly isAcademic?: boolean;
  readonly gradeId?: string | null;
  readonly approvingAuthorityDesignationId?: string | null;
  readonly sortOrder?: number;
  readonly status?: MasterStatus;
}

export interface CreateGradeInput {
  readonly code: string;
  readonly name: string;
  readonly level: number;
  readonly payScaleReference?: string | null;
}

export interface CreateCostCenterInput {
  readonly legalEntityId: string;
  readonly code: string;
  readonly name: string;
}

export interface CreateLocationInput {
  readonly code: string;
  readonly name: string;
  readonly type: LocationType;
  readonly parentId?: string | null;
  readonly address?: string | null;
  readonly latitude?: number | null;
  readonly longitude?: number | null;
  readonly geofenceRadiusM?: number | null;
}
