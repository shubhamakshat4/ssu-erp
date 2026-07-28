/**
 * The campus, its faculties and its departments.
 *
 * ASM-22 is explicit that this structure is placeholder data and must be
 * replaced with the university's actual faculties and departments before any
 * demonstration to leadership. It lives here with the demo data, where it is
 * obviously provisional, rather than with the organisation configuration, where
 * it would look settled — and the console says so at the end of every run.
 *
 * Idempotent: every unit is looked up by code before it is created, so a second
 * run finds what the first one made.
 */
import { isErr, type Result } from '../../../src/lib/result';
import type { Actor } from '../../../src/modules/platform/access/api';
import {
  createCostCenter,
  createLocation,
  createOrgUnit,
  getCostCenters,
  getLegalEntities,
  getLocations,
  getOrgTree,
  type OrgTreeNode,
} from '../../../src/modules/platform/organisation/api';

/** All a seeded unit is ever asked for. */
export interface DemoUnit {
  readonly id: string;
  readonly code: string;
}

const FACULTIES: { code: string; name: string; short: string; departments: { code: string; name: string }[] }[] = [
  {
    code: 'FOM',
    name: 'Faculty of Management Studies',
    short: 'Management',
    departments: [
      { code: 'MGT-BUS', name: 'Department of Business Management' },
      { code: 'MGT-FIN', name: 'Department of Finance and Accounting' },
      { code: 'MGT-MKT', name: 'Department of Marketing' },
    ],
  },
  {
    code: 'FOE',
    name: 'Faculty of Engineering and Technology',
    short: 'Engineering',
    departments: [
      { code: 'ENG-CSE', name: 'Department of Computer Science and Engineering' },
      { code: 'ENG-MEC', name: 'Department of Mechanical Engineering' },
      { code: 'ENG-CIV', name: 'Department of Civil Engineering' },
    ],
  },
  {
    code: 'FOA',
    name: 'Faculty of Arts, Communication and Indic Studies',
    short: 'Arts',
    departments: [
      { code: 'ART-SAN', name: 'Department of Sanskrit and Indic Studies' },
      { code: 'ART-ENG', name: 'Department of English' },
      { code: 'ART-JMC', name: 'Department of Journalism and Mass Communication' },
    ],
  },
  {
    code: 'FOS',
    name: 'Faculty of Science',
    short: 'Science',
    departments: [
      { code: 'SCI-PHY', name: 'Department of Physics' },
      { code: 'SCI-CHM', name: 'Department of Chemistry' },
    ],
  },
  {
    code: 'FOY',
    name: 'Faculty of Yoga, Naturopathy and Wellness',
    short: 'Yoga and Wellness',
    departments: [
      { code: 'YOG-YNS', name: 'Department of Yogic Science' },
      { code: 'YOG-NAT', name: 'Department of Naturopathy' },
    ],
  },
];

const ADMIN_DEPARTMENTS = [
  { code: 'ADM-REG', name: "Registrar's Office" },
  { code: 'ADM-HR', name: 'Human Resources' },
  { code: 'ADM-FIN', name: 'Finance and Accounts' },
  { code: 'ADM-IT', name: 'Information Technology' },
  { code: 'ADM-LIB', name: 'Library' },
  { code: 'ADM-HST', name: 'Hostel and Student Welfare' },
  { code: 'ADM-EST', name: 'Estate and Maintenance' },
  { code: 'ADM-SEC', name: 'Security' },
  { code: 'ADM-TRN', name: 'Transport' },
  { code: 'ADM-ADM', name: 'Admissions' },
];

const BUILDINGS = [
  { code: 'BLD-AA', name: 'Academic Block A' },
  { code: 'BLD-AB', name: 'Academic Block B' },
  { code: 'BLD-ADMIN', name: 'Administrative Block' },
  { code: 'BLD-LIB', name: 'Library' },
  { code: 'BLD-HOSTEL', name: 'Hostel Block' },
];

export interface DemoStructure {
  readonly legalEntityId: string;
  readonly universityId: string;
  readonly campusId: string;
  /** Faculty units, keyed by code. */
  readonly faculties: ReadonlyMap<string, DemoUnit>;
  /** Every teaching department, keyed by code. */
  readonly teachingDepartments: ReadonlyMap<string, DemoUnit>;
  /** Every administrative department, keyed by code. */
  readonly adminDepartments: ReadonlyMap<string, DemoUnit>;
  /** Which faculty each teaching department belongs to. */
  readonly facultyOfDepartment: ReadonlyMap<string, string>;
  readonly locationIds: readonly string[];
}

function unwrap<T>(result: Result<T>, what: string): T {
  if (isErr(result)) throw new Error(`${what}: ${result.error.code} ${result.error.message}`);
  return result.data;
}

export async function seedStructure(actor: Actor, joinedFrom: Date): Promise<DemoStructure> {
  const entity = unwrap(await getLegalEntities(actor), 'legal entities')[0];
  if (entity === undefined) throw new Error('No legal entity. The configuration seed must run first.');

  // Existing units, so a second run adopts rather than duplicates. The tree
  // arrives nested; flattening it is what makes a lookup by code possible.
  const flatten = (nodes: readonly OrgTreeNode[]): DemoUnit[] =>
    nodes.flatMap((node) => [{ id: node.unit.id, code: node.unit.code }, ...flatten(node.children)]);
  const existing = new Map<string, DemoUnit>(
    flatten(unwrap(await getOrgTree(actor), 'org tree')).map((unit) => [unit.code, unit]),
  );

  const ensureCostCentre = async (code: string, name: string): Promise<string> => {
    const centres = unwrap(await getCostCenters(actor), 'cost centres');
    const found = centres.find((centre) => centre.code === code);
    if (found !== undefined) return found.id;
    return unwrap(await createCostCenter(actor, { legalEntityId: entity.id, code, name }), `cost centre ${code}`).id;
  };

  const ensureUnit = async (input: {
    code: string;
    name: string;
    shortName?: string;
    type: 'UNIVERSITY' | 'CAMPUS' | 'SCHOOL' | 'DEPARTMENT';
    parentId?: string | null;
    costCenterId?: string | null;
  }): Promise<DemoUnit> => {
    const found = existing.get(input.code);
    if (found !== undefined) return found;

    const created = unwrap(
      await createOrgUnit(actor, {
        legalEntityId: entity.id,
        code: input.code,
        name: input.name,
        shortName: input.shortName ?? null,
        type: input.type,
        parentId: input.parentId ?? null,
        costCenterId: input.costCenterId ?? null,
        effectiveFrom: joinedFrom,
      }),
      `org unit ${input.code}`,
    );
    const unit: DemoUnit = { id: created.id, code: created.code };
    existing.set(unit.code, unit);
    return unit;
  };

  const university = await ensureUnit({ code: 'SSU', name: 'Sri Sri University', type: 'UNIVERSITY' });
  const campus = await ensureUnit({
    code: 'CUTTACK',
    name: 'Cuttack Campus',
    type: 'CAMPUS',
    parentId: university.id,
  });

  const faculties = new Map<string, DemoUnit>();
  const teachingDepartments = new Map<string, DemoUnit>();
  const facultyOfDepartment = new Map<string, string>();

  for (const faculty of FACULTIES) {
    const costCentreId = await ensureCostCentre(`CC-${faculty.code}`, `${faculty.name} cost centre`);
    const unit = await ensureUnit({
      code: faculty.code,
      name: faculty.name,
      shortName: faculty.short,
      type: 'SCHOOL',
      parentId: campus.id,
      costCenterId: costCentreId,
    });
    faculties.set(faculty.code, unit);

    for (const department of faculty.departments) {
      const created = await ensureUnit({
        code: department.code,
        name: department.name,
        type: 'DEPARTMENT',
        parentId: unit.id,
        costCenterId: costCentreId,
      });
      teachingDepartments.set(department.code, created);
      facultyOfDepartment.set(department.code, faculty.code);
    }
  }

  const adminDepartments = new Map<string, DemoUnit>();
  for (const department of ADMIN_DEPARTMENTS) {
    const costCentreId = await ensureCostCentre(`CC-${department.code}`, `${department.name} cost centre`);
    adminDepartments.set(
      department.code,
      await ensureUnit({
        code: department.code,
        name: department.name,
        type: 'DEPARTMENT',
        parentId: campus.id,
        costCenterId: costCentreId,
      }),
    );
  }

  // Locations are where people sit, not where they report — a separate tree.
  const knownLocations = new Map(unwrap(await getLocations(actor), 'locations').map((row) => [row.code, row]));
  const campusLocation =
    knownLocations.get('LOC-CUTTACK') ??
    unwrap(
      await createLocation(actor, {
        code: 'LOC-CUTTACK',
        name: 'Cuttack Campus',
        type: 'CAMPUS',
        address: 'Ward No. 3, Sandhapur, Godisahi, Cuttack, Odisha 754006',
      }),
      'campus location',
    );

  const locationIds: string[] = [campusLocation.id];
  for (const building of BUILDINGS) {
    const found = knownLocations.get(building.code);
    locationIds.push(
      found?.id ??
        unwrap(
          await createLocation(actor, {
            code: building.code,
            name: building.name,
            type: 'BUILDING',
            parentId: campusLocation.id,
          }),
          `location ${building.code}`,
        ).id,
    );
  }

  return {
    legalEntityId: entity.id,
    universityId: university.id,
    campusId: campus.id,
    faculties,
    teachingDepartments,
    adminDepartments,
    facultyOfDepartment,
    locationIds,
  };
}
