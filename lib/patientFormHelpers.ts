import { z } from "zod";

// ---------------------------------------------------------------------------
// Patient form helpers — shared validation, serialization & form state
// ---------------------------------------------------------------------------

interface PrismaPatientLike {
  id: string;
  patientId: string;
  fullname: string | null;
  gender: string;
  dateOfBirth: Date | string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  emergencyName: string | null;
  relationship: string | null;
  emergencyPhone: string | null;
  bloodGroup: string;
  age: number | null;
  allergies: string | null;
  profileImage: string | null;
}

export interface SerializedPatientForEdit {
  id: string;
  patientId: string;
  fullname: string;
  gender: string;
  dateOfBirth: string;
  phone: string;
  email: string;
  address: string;
  emergencyName: string;
  relationship: string;
  emergencyPhone: string;
  bloodGroup: string;
  age: string;
  allergies: string;
  profileImage: string;
}

export interface PatientFormState {
  success: boolean;
  message: string;
  fieldErrors: Record<string, string>;
  values: Record<string, string>;
}

export const PATIENT_PHONE_REGEX = /^01[0-9]{9}$/;

const GENDER_TO_FORM: Record<string, string> = {
  MALE: "Male",
  FEMALE: "Female",
  OTHER: "Other",
};

/** Empty field-error map reused by create/edit patient server action states */
export const emptyPatientFieldErrors: Record<string, string> = {
  fullname: "",
  gender: "",
  dateOfBirth: "",
  phone: "",
  email: "",
  address: "",
  emergencyName: "",
  relationship: "",
  emergencyPhone: "",
  bloodGroup: "",
  age: "",
  allergies: "",
  profileImage: "",
};

/** Default empty values for patient creation form */
export const emptyPatientFormValues: Record<string, string> = {
  fullname: "",
  gender: "",
  dateOfBirth: "",
  phone: "",
  email: "",
  address: "",
  emergencyName: "",
  relationship: "",
  emergencyPhone: "",
  bloodGroup: "O_Positive",
  age: "",
  allergies: "",
  profileImage: "",
};

/** Extract string values from FormData or raw JSON payloads for form state */
export function extractPatientFormValues(
  raw: Record<string, FormDataEntryValue | unknown>
): Record<string, string> {
  return {
    fullname: String(raw.fullname ?? ""),
    gender: String(raw.gender ?? ""),
    dateOfBirth: String(raw.dateOfBirth ?? ""),
    phone: String(raw.phone ?? ""),
    email: String(raw.email ?? ""),
    address: String(raw.address ?? ""),
    emergencyName: String(raw.emergencyName ?? ""),
    relationship: String(raw.relationship ?? ""),
    emergencyPhone: String(raw.emergencyPhone ?? ""),
    bloodGroup: String(raw.bloodGroup || "O_Positive"),
    age: String(raw.age ?? ""),
    allergies: String(raw.allergies ?? ""),
    profileImage: String(raw.profileImage ?? ""),
  };
}

export function isValidOptionalPhone(value: string): boolean {
  if (!value) return true;
  return /^[+()\-\s0-9]{7,20}$/.test(value);
}

export function isValidOptionalEmail(value: string): boolean {
  if (!value) return true;
  return z.string().email().safeParse(value).success;
}

export function isValidOptionalDate(value: string): boolean {
  if (!value) return true;
  const date = new Date(`${value}T00:00:00`);
  return !Number.isNaN(date.getTime()) && date <= new Date();
}

export function toNullableString(value: string | null | undefined): string | null {
  const trimmed = String(value ?? "").trim();
  return trimmed ? trimmed : null;
}

export function normalizeOptionalEmail(value: string | null | undefined): string | null {
  const trimmed = String(value ?? "").trim().toLowerCase();
  return trimmed ? trimmed : null;
}

export function toNullableAge(value: string | number | null | undefined): number | null | undefined {
  if (value === null || value === undefined) return null;
  const trimmed = String(value).trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed)) return undefined;
  return parsed;
}

export function buildPatientFallbackEmail(patientId: string): string {
  return `${patientId.toLowerCase()}@patient.hms.local`;
}

const patientBaseSchema = z.object({
  receptionistId: z.string().optional(),
  fullname: z
    .string()
    .trim()
    .min(1, "Full name is required")
    .min(3, "Full name must be at least 3 characters"),
  gender: z
    .enum(["Male", "Female", "Other"], "Gender is required")
    .transform((value) => value.toUpperCase()),
  dateOfBirth: z
    .string()
    .trim()
    .default("")
    .refine(isValidOptionalDate, "Date of birth cannot be in the future"),
  phone: z
    .string()
    .trim()
    .min(1, "Phone number is required")
    .regex(PATIENT_PHONE_REGEX, "Invalid phone number format"),
  email: z
    .string()
    .trim()
    .default("")
    .refine(isValidOptionalEmail, "Enter a valid email address"),
  address: z.string().trim().default(""),
  emergencyName: z.string().trim().default(""),
  relationship: z.string().trim().default(""),
  emergencyPhone: z
    .string()
    .trim()
    .default("")
    .refine(isValidOptionalPhone, "Enter a valid emergency phone number"),
  bloodGroup: z.enum(
    [
      "A_Positive",
      "A_Negative",
      "B_Positive",
      "B_Negative",
      "AB_Positive",
      "AB_Negative",
      "O_Positive",
      "O_Negative",
    ],
    "Blood group is required"
  ),
  age: z
    .union([z.string(), z.number()])
    .optional()
    .default("")
    .transform((value) => (value === undefined ? "" : String(value).trim()))
    .refine((value) => {
      if (!value) return true;
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed >= 0 && parsed <= 150;
    }, "Age must be a whole number between 0 and 150"),
  allergies: z.string().trim().default(""),
  profileImage: z
    .string()
    .trim()
    .url("Uploaded image URL is invalid")
    .optional()
    .or(z.literal("")),
});

export const patientCreateSchema = patientBaseSchema;

export const patientUpdateSchema = patientBaseSchema.extend({
  id: z.string().trim().min(1, "Patient record is missing"),
});

export type PatientCreateInput = z.infer<typeof patientCreateSchema>;
export type PatientUpdateInput = z.infer<typeof patientUpdateSchema>;

export function mapPatientZodErrors(
  error: z.ZodError
): Record<string, string> {
  const fieldErrors = error.flatten().fieldErrors as Record<
    string,
    string[] | undefined
  >;

  return {
    fullname: fieldErrors.fullname?.[0] || "",
    gender: fieldErrors.gender?.[0] || "",
    dateOfBirth: fieldErrors.dateOfBirth?.[0] || "",
    phone: fieldErrors.phone?.[0] || "",
    email: fieldErrors.email?.[0] || "",
    address: fieldErrors.address?.[0] || "",
    emergencyName: fieldErrors.emergencyName?.[0] || "",
    relationship: fieldErrors.relationship?.[0] || "",
    emergencyPhone: fieldErrors.emergencyPhone?.[0] || "",
    bloodGroup: fieldErrors.bloodGroup?.[0] || "",
    age: fieldErrors.age?.[0] || "",
    allergies: fieldErrors.allergies?.[0] || "",
    profileImage: fieldErrors.profileImage?.[0] || "",
  };
}

/** Format a stored DateTime as YYYY-MM-DD for <input type="date" /> */
export function formatDateForInput(date: Date | string | null | undefined): string {
  if (!date) return "";

  const parsed = new Date(date);
  if (Number.isNaN(parsed.getTime())) return "";

  return parsed.toISOString().slice(0, 10);
}

/** Map Prisma Gender enum to the select values used in patient forms */
export function genderForForm(gender: string): string {
  return GENDER_TO_FORM[gender] ?? "";
}

/**
 * Convert a Prisma patient record into a plain object safe to pass
 * from a Server Component to the edit-patient client modal.
 */
export function serializePatientForEditForm(patient: PrismaPatientLike): SerializedPatientForEdit {
  return {
    id: patient.id,
    patientId: patient.patientId,
    fullname: patient.fullname ?? "",
    gender: genderForForm(patient.gender),
    dateOfBirth: formatDateForInput(patient.dateOfBirth),
    phone: patient.phone ?? "",
    email: patient.email ?? "",
    address: patient.address ?? "",
    emergencyName: patient.emergencyName ?? "",
    relationship: patient.relationship ?? "",
    emergencyPhone: patient.emergencyPhone ?? "",
    bloodGroup: patient.bloodGroup ?? "O_Positive",
    age: patient.age != null ? String(patient.age) : "",
    allergies: patient.allergies ?? "",
    profileImage: patient.profileImage ?? "",
  };
}

/** Build the initial useActionState payload for EditPatientModal */
export function buildEditPatientInitialState(patient: SerializedPatientForEdit): PatientFormState {
  return {
    success: false,
    message: "",
    fieldErrors: { ...emptyPatientFieldErrors },
    values: {
      fullname: patient.fullname,
      gender: patient.gender,
      dateOfBirth: patient.dateOfBirth,
      phone: patient.phone,
      email: patient.email,
      address: patient.address,
      emergencyName: patient.emergencyName,
      relationship: patient.relationship,
      emergencyPhone: patient.emergencyPhone,
      bloodGroup: patient.bloodGroup,
      age: patient.age,
      allergies: patient.allergies,
      profileImage: patient.profileImage,
    },
  };
}
