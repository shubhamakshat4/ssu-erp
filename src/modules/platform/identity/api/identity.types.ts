/**
 * DTOs other modules and the UI receive. Never a Prisma model.
 *
 * These are the published contract: additive only. A field added here is safe;
 * one removed or repurposed breaks a caller we cannot see from this module.
 */
import type {
  AddressType,
  BloodGroup,
  Gender,
  IdentifierType,
  PersonStatus,
} from '@/modules/platform/identity/domain/person';

export type { AddressType, BloodGroup, Gender, IdentifierType, PersonStatus };

export interface PersonSummary {
  readonly id: string;
  readonly universityId: string;
  readonly displayName: string;
  readonly status: PersonStatus;
  readonly personalEmail: string | null;
  readonly personalMobile: string | null;
}

export interface PersonDetail extends PersonSummary {
  readonly title: string | null;
  readonly firstName: string;
  readonly middleName: string | null;
  readonly lastName: string;
  readonly preferredName: string | null;
  readonly legalName: string;
  /** Masked unless the caller holds identity.person.unmask. */
  readonly dateOfBirth: string | null;
  readonly gender: Gender | null;
  readonly bloodGroup: BloodGroup | null;
  readonly nationality: string | null;
  readonly photoDocumentId: string | null;
}

export interface PersonIdentifierView {
  readonly id: string;
  readonly type: IdentifierType;
  /** Masked unless the caller holds identity.identifier.unmask. */
  readonly value: string;
  readonly isMasked: boolean;
  readonly isVerified: boolean;
  readonly verifiedAt: Date | null;
}

export interface PersonAddressView {
  readonly id: string;
  readonly type: AddressType;
  readonly line1: string;
  readonly line2: string | null;
  readonly city: string;
  readonly district: string | null;
  readonly state: string;
  readonly pincode: string;
  readonly country: string;
  readonly effectiveFrom: Date;
  readonly effectiveTo: Date | null;
}

export interface CreatePersonInput {
  readonly title?: string | null;
  readonly firstName: string;
  readonly middleName?: string | null;
  readonly lastName: string;
  readonly preferredName?: string | null;
  readonly dateOfBirth?: Date | null;
  readonly gender?: Gender | null;
  readonly bloodGroup?: BloodGroup | null;
  readonly nationality?: string | null;
  readonly personalEmail?: string | null;
  readonly personalMobile?: string | null;
  /** Supplied only when migrating existing records; otherwise allocated (ASM-21). */
  readonly universityId?: string | null;
}

export interface UpdatePersonInput {
  readonly title?: string | null;
  readonly firstName?: string;
  readonly middleName?: string | null;
  readonly lastName?: string;
  readonly preferredName?: string | null;
  readonly dateOfBirth?: Date | null;
  readonly gender?: Gender | null;
  readonly bloodGroup?: BloodGroup | null;
  readonly nationality?: string | null;
  readonly personalEmail?: string | null;
  readonly personalMobile?: string | null;
  readonly status?: PersonStatus;
}

export interface AddIdentifierInput {
  readonly personId: string;
  readonly type: IdentifierType;
  readonly value: string;
}

export interface AddAddressInput {
  readonly personId: string;
  readonly type: AddressType;
  readonly line1: string;
  readonly line2?: string | null;
  readonly city: string;
  readonly district?: string | null;
  readonly state: string;
  readonly pincode: string;
  readonly country?: string;
  readonly effectiveFrom: Date;
}

export interface PersonSearchInput {
  readonly query?: string;
  readonly status?: PersonStatus;
  readonly page?: number;
  readonly pageSize?: number;
}
