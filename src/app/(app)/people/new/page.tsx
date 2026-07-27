import Link from 'next/link';

import { ActionForm } from '@/components/action-form';
import { EnumSelect, Field, TextInput } from '@/components/field';
import { BLOOD_GROUPS, GENDERS } from '@/modules/platform/identity/api';

import { createPersonAction } from '../actions';

export default function NewPersonPage() {
  return (
    <div className="max-w-2xl space-y-8">
      <div>
        <Link href="/people" className="text-muted-foreground text-sm underline-offset-4 hover:underline">
          ← People
        </Link>
        <h1 className="mt-2 text-2xl font-semibold tracking-tight">Add a person</h1>
        <p className="text-muted-foreground mt-1 text-sm">
          Step one of two. This records the human being. Their employment is a separate step, added from their
          record once this is saved — a person may hold several affiliations over time, and none of them belong
          here.
        </p>
      </div>

      <ActionForm action={createPersonAction} submitLabel="Create person">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Title" htmlFor="title">
            <TextInput id="title" name="title" placeholder="Dr, Prof, Mr, Ms" maxLength={16} />
          </Field>
          <Field label="Preferred name" htmlFor="preferredName" hint="Shown in place of the first name">
            <TextInput id="preferredName" name="preferredName" maxLength={80} />
          </Field>
          <Field label="First name" htmlFor="firstName">
            <TextInput id="firstName" name="firstName" required maxLength={80} />
          </Field>
          <Field label="Middle name" htmlFor="middleName">
            <TextInput id="middleName" name="middleName" maxLength={80} />
          </Field>
          <Field label="Last name" htmlFor="lastName" className="sm:col-span-2">
            <TextInput id="lastName" name="lastName" required maxLength={80} />
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Date of birth" htmlFor="dateOfBirth" hint="Masked by default in every screen">
            <TextInput id="dateOfBirth" name="dateOfBirth" type="date" />
          </Field>
          <Field label="Gender" htmlFor="gender">
            <EnumSelect id="gender" name="gender" options={GENDERS} defaultValue="UNDISCLOSED" />
          </Field>
          <Field label="Blood group" htmlFor="bloodGroup">
            <select
              id="bloodGroup"
              name="bloodGroup"
              defaultValue=""
              className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
            >
              <option value="">Not recorded</option>
              {BLOOD_GROUPS.map((group) => (
                <option key={group} value={group}>
                  {group.replace('_POSITIVE', '+').replace('_NEGATIVE', '−')}
                </option>
              ))}
            </select>
          </Field>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Nationality" htmlFor="nationality">
            <TextInput id="nationality" name="nationality" defaultValue="Indian" maxLength={60} />
          </Field>
          <Field label="Personal email" htmlFor="personalEmail">
            <TextInput id="personalEmail" name="personalEmail" type="email" maxLength={120} />
          </Field>
          <Field label="Personal mobile" htmlFor="personalMobile">
            <TextInput id="personalMobile" name="personalMobile" maxLength={20} />
          </Field>
        </div>

        <Field
          label="University id"
          htmlFor="universityId"
          hint="Leave blank to allocate one. Fill it in only when migrating an existing record (ASM-21)."
        >
          <TextInput id="universityId" name="universityId" maxLength={40} />
        </Field>
      </ActionForm>
    </div>
  );
}
