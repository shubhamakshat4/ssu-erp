/**
 * platform/identity — Person, identifiers, addresses, user accounts
 *
 * Public surface of this module. Other modules import from here and
 * nowhere else (CLAUDE.md §2.3). Contracts are additive: add exports,
 * never remove, rename or repurpose one.
 *
 * Phase 1 covers person, identifiers and addresses. User accounts arrive with
 * authentication in Phase 3.
 */
export {
  addAddress,
  addIdentifier,
  createPerson,
  findPersonByUniversityId,
  getAddresses,
  getIdentifiers,
  getPerson,
  getPersonSummaries,
  searchPersons,
  updatePerson,
} from '@/modules/platform/identity/application/person.service';

export {
  ADDRESS_TYPES,
  BLOOD_GROUPS,
  GENDERS,
  IDENTIFIER_TYPES,
  PERSON_STATUSES,
  displayNameOf,
  legalNameOf,
  validateIdentifier,
} from '@/modules/platform/identity/domain/person';

export type {
  AddAddressInput,
  AddIdentifierInput,
  AddressType,
  BloodGroup,
  CreatePersonInput,
  Gender,
  IdentifierType,
  PersonAddressView,
  PersonDetail,
  PersonIdentifierView,
  PersonSearchInput,
  PersonStatus,
  PersonSummary,
  UpdatePersonInput,
} from '@/modules/platform/identity/api/identity.types';
