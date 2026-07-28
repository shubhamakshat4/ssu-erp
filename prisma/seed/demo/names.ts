/**
 * Names for the demo population.
 *
 * Odia and eastern-Indian names, because the university is in Cuttack and a
 * demo staffed entirely by north-Indian names reads as obviously synthetic to
 * the people in the room. The spec suggests faker; these curated pools do the
 * same job without a dependency, and with control over the register — a
 * Professor of Sanskrit and a Security Supervisor should not sound alike.
 *
 * **These are invented people.** Never load real employee data into this system
 * (CLAUDE.md §1). Any resemblance to a member of staff is coincidence, and if
 * one is noticed during a demo, change the seed rather than explain it away.
 */
import type { Random } from './random';

const MALE_GIVEN = [
  'Abhisek', 'Ajay', 'Akshaya', 'Amiya', 'Ananta', 'Arun', 'Ashutosh', 'Bibhuti', 'Bijay', 'Biswajit',
  'Chandan', 'Debasis', 'Dhruba', 'Dillip', 'Gagan', 'Gopal', 'Hrushikesh', 'Jagannath', 'Jyoti', 'Kailash',
  'Kishore', 'Lalit', 'Manas', 'Manoj', 'Nabin', 'Narayan', 'Niranjan', 'Pradeep', 'Pramod', 'Prasanta',
  'Rabindra', 'Rajesh', 'Rakesh', 'Ramesh', 'Sanjay', 'Santosh', 'Sarat', 'Satyajit', 'Saurav', 'Shiba',
  'Soumya', 'Subrat', 'Sudhir', 'Sujit', 'Sunil', 'Surya', 'Tapan', 'Trilochan', 'Umakanta', 'Yudhistir',
];

const FEMALE_GIVEN = [
  'Aditi', 'Anasuya', 'Ankita', 'Aparajita', 'Archana', 'Asha', 'Bandita', 'Basanti', 'Bhagyashree', 'Chandrika',
  'Debasmita', 'Deepika', 'Gayatri', 'Itishree', 'Jayanti', 'Jhilli', 'Kabita', 'Kalpana', 'Kamala', 'Lipsa',
  'Madhusmita', 'Mamata', 'Manasi', 'Meenakshi', 'Namrata', 'Nandini', 'Nilima', 'Padmini', 'Pragyan', 'Pratima',
  'Priyanka', 'Rashmita', 'Rekha', 'Rojalin', 'Sabita', 'Sanghamitra', 'Saraswati', 'Sasmita', 'Shubhalaxmi', 'Smita',
  'Snigdha', 'Subhashree', 'Sujata', 'Sunita', 'Suchitra', 'Swagatika', 'Tanuja', 'Trupti', 'Urmila', 'Yashodhara',
];

const SURNAMES = [
  'Acharya', 'Behera', 'Bhoi', 'Biswal', 'Champatiray', 'Dalai', 'Das', 'Dash', 'Dhal', 'Dora',
  'Gantayat', 'Ghadai', 'Hota', 'Jena', 'Kanungo', 'Kar', 'Khuntia', 'Lenka', 'Mahapatra', 'Mahanta',
  'Mallick', 'Mangaraj', 'Meher', 'Mishra', 'Mohanty', 'Muduli', 'Nayak', 'Nanda', 'Padhi', 'Padhy',
  'Panda', 'Pani', 'Parida', 'Pattanaik', 'Pradhan', 'Rath', 'Rout', 'Sabat', 'Sahoo', 'Samal',
  'Satpathy', 'Senapati', 'Sethi', 'Singh', 'Sundaray', 'Swain', 'Tripathy',
];

/** Middle names are common but not universal here, so they are optional. */
const MIDDLE = ['Kumar', 'Chandra', 'Prasad', 'Ranjan', 'Mohan', 'Narayan', 'Kishore', 'Bhusan'];
const MIDDLE_FEMALE = ['Rani', 'Kumari', 'Lata', 'Prava', 'Manjari'];

export type Gender = 'MALE' | 'FEMALE';

export interface GeneratedName {
  readonly firstName: string;
  readonly middleName: string | null;
  readonly lastName: string;
  readonly gender: Gender;
}

/**
 * A name nobody in the building has.
 *
 * `used` carries the names already generated so a demo does not end up with two
 * people called the same thing sitting in the same department — which reads as
 * a bug in the system rather than a coincidence in the data.
 */
export function generateName(random: Random, gender: Gender, used: Set<string>): GeneratedName {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    const given = random.pick(gender === 'MALE' ? MALE_GIVEN : FEMALE_GIVEN);
    const surname = random.pick(SURNAMES);
    const key = `${given} ${surname}`;
    if (used.has(key)) continue;

    used.add(key);
    return {
      firstName: given,
      middleName: random.chance(0.35)
        ? random.pick(gender === 'MALE' ? MIDDLE : MIDDLE_FEMALE)
        : null,
      lastName: surname,
      gender,
    };
  }

  // Exhausted after two hundred tries — over two thousand combinations exist,
  // so this only happens if the population outgrows the pools. Say so rather
  // than quietly returning a duplicate.
  throw new Error('The name pools are too small for this population. Add more names.');
}

/** `subrat.mohanty` — the shape official addresses take here. */
export function emailLocalPart(name: GeneratedName, taken: Set<string>): string {
  const base = `${name.firstName}.${name.lastName}`.toLowerCase().replace(/[^a-z.]/g, '');
  if (!taken.has(base)) {
    taken.add(base);
    return base;
  }

  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}${String(suffix)}`;
    if (!taken.has(candidate)) {
      taken.add(candidate);
      return candidate;
    }
  }
}

/** An Indian mobile number that cannot be a real one: the 5550 prefix block. */
export function mobileNumber(random: Random): string {
  return `+9198${String(random.int(0, 9))}5550${String(random.int(100, 999))}`;
}
