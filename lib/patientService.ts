import { Gender, Prisma } from "@prisma/client";
import { hashPassword } from "@/lib/auth";
import prisma from "@/lib/prisma";
import {
  buildPatientFallbackEmail,
  normalizeOptionalEmail,
  type PatientCreateInput,
  type PatientUpdateInput,
  toNullableAge,
  toNullableString,
} from "@/lib/patientFormHelpers";

export type SafePatientSummary = {
  id: string;
  patientId: string;
  fullname: string;
  phone: string;
  email: string | null;
  userId: string;
};

export class PatientConflictError extends Error {
  readonly field: "phone" | "email";

  constructor(field: "phone" | "email", message: string) {
    super(message);
    this.name = "PatientConflictError";
    this.field = field;
  }
}

export class PatientNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatientNotFoundError";
  }
}

export class PatientServiceConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PatientServiceConfigError";
  }
}

function buildPatientId(): string {
  const year = new Date().getFullYear();
  const random = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `PAT-${year}-${random}`;
}

function getUniqueConstraintTargets(error: Prisma.PrismaClientKnownRequestError): string[] {
  const target = error.meta?.target;
  if (!target) return [];
  const items = Array.isArray(target) ? target : [target];
  return items.map((item) => String(item).toLowerCase());
}

function getDefaultPatientPassword(): string {
  const password = process.env.PATIENT_PASSWORD?.trim();
  if (!password) {
    throw new PatientServiceConfigError(
      "PATIENT_PASSWORD is not configured in environment variables."
    );
  }
  return password;
}

function buildPatientDataPayload(
  input: PatientCreateInput | PatientUpdateInput,
  normalizedEmail: string | null
) {
  const parsedAge = toNullableAge(input.age);

  return {
    fullname: input.fullname,
    gender: input.gender as Gender,
    dateOfBirth: input.dateOfBirth ? new Date(`${input.dateOfBirth}T00:00:00`) : null,
    phone: input.phone,
    email: normalizedEmail,
    address: toNullableString(input.address),
    bloodGroup: input.bloodGroup,
    age: parsedAge === undefined ? null : parsedAge,
    allergies: toNullableString(input.allergies),
    emergencyName: toNullableString(input.emergencyName),
    emergencyPhone: toNullableString(input.emergencyPhone),
    relationship: toNullableString(input.relationship),
    profileImage: toNullableString(input.profileImage),
  };
}

/**
 * Atomically create a Patient record and its associated PATIENT User account.
 * Rolls back both records if any constraint or persistence failure occurs.
 */
export async function createPatientWithUserAccount(
  input: PatientCreateInput
): Promise<SafePatientSummary> {
  const defaultPassword = getDefaultPatientPassword();
  const hashedPassword = await hashPassword(defaultPassword);
  const normalizedEmail = normalizeOptionalEmail(input.email);
  const patientPayload = buildPatientDataPayload(input, normalizedEmail);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await prisma.$transaction(async (tx) => {
        const [existingUserByPhone, existingPatientByPhone] = await Promise.all([
          tx.user.findUnique({
            where: { phone: input.phone },
            select: { id: true },
          }),
          tx.patient.findUnique({
            where: { phone: input.phone },
            select: { id: true },
          }),
        ]);

        if (existingUserByPhone || existingPatientByPhone) {
          throw new PatientConflictError(
            "phone",
            "A user or patient with this phone number already exists."
          );
        }

        if (normalizedEmail) {
          const [existingUserByEmail, existingPatientByEmail] = await Promise.all([
            tx.user.findUnique({
              where: { email: normalizedEmail },
              select: { id: true },
            }),
            tx.patient.findFirst({
              where: { email: normalizedEmail },
              select: { id: true },
            }),
          ]);

          if (existingUserByEmail || existingPatientByEmail) {
            throw new PatientConflictError(
              "email",
              "An account with this email address already exists."
            );
          }
        }

        const patientId = buildPatientId();
        const userEmail = normalizedEmail ?? buildPatientFallbackEmail(patientId);

        const user = await tx.user.create({
          data: {
            email: userEmail,
            phone: input.phone,
            password: hashedPassword,
            role: "PATIENT",
          },
          select: {
            id: true,
            phone: true,
          },
        });

        const patient = await tx.patient.create({
          data: {
            ...patientPayload,
            patientId,
            phone: user.phone,
            userId: user.id,
          },
          select: {
            id: true,
            patientId: true,
            fullname: true,
            phone: true,
            email: true,
            userId: true,
          },
        });

        return patient;
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        const targets = getUniqueConstraintTargets(error);

        if (targets.some((t) => t.includes("patientid")) && attempt < 2) {
          continue;
        }
        if (targets.some((t) => t.includes("phone"))) {
          throw new PatientConflictError(
            "phone",
            "A user or patient with this phone number already exists."
          );
        }
        if (targets.some((t) => t.includes("email"))) {
          throw new PatientConflictError(
            "email",
            "An account with this email address already exists."
          );
        }
      }

      throw error;
    }
  }

  throw new Error("Could not generate a unique patient ID. Please try again.");
}

/**
 * Atomically update a Patient record and synchronize phone/email on the linked User account.
 */
export async function updatePatientWithUserSync(
  input: PatientUpdateInput
): Promise<SafePatientSummary> {
  const normalizedEmail = normalizeOptionalEmail(input.email);
  const patientPayload = buildPatientDataPayload(input, normalizedEmail);

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.patient.findUnique({
        where: { id: input.id },
        select: {
          id: true,
          patientId: true,
          phone: true,
          email: true,
          userId: true,
          user: {
            select: {
              id: true,
              email: true,
              phone: true,
            },
          },
        },
      });

      if (!existing) {
        throw new PatientNotFoundError("Patient record could not be found.");
      }

      const [conflictingUserByPhone, conflictingPatientByPhone] = await Promise.all([
        tx.user.findFirst({
          where: {
            phone: input.phone,
            NOT: { id: existing.userId },
          },
          select: { id: true },
        }),
        tx.patient.findFirst({
          where: {
            phone: input.phone,
            NOT: { id: existing.id },
          },
          select: { id: true },
        }),
      ]);

      if (conflictingUserByPhone || conflictingPatientByPhone) {
        throw new PatientConflictError(
          "phone",
          "A user or patient with this phone number already exists."
        );
      }

      if (normalizedEmail) {
        const [conflictingUserByEmail, conflictingPatientByEmail] = await Promise.all([
          tx.user.findFirst({
            where: {
              email: normalizedEmail,
              NOT: { id: existing.userId },
            },
            select: { id: true },
          }),
          tx.patient.findFirst({
            where: {
              email: normalizedEmail,
              NOT: { id: existing.id },
            },
            select: { id: true },
          }),
        ]);

        if (conflictingUserByEmail || conflictingPatientByEmail) {
          throw new PatientConflictError(
            "email",
            "An account with this email address already exists."
          );
        }
      }

      const nextUserEmail =
        normalizedEmail ??
        (existing.user.email.endsWith("@patient.hms.local")
          ? existing.user.email
          : buildPatientFallbackEmail(existing.patientId));

      const updatedUser = await tx.user.update({
        where: { id: existing.userId },
        data: {
          phone: input.phone,
          email: nextUserEmail,
        },
        select: {
          id: true,
          phone: true,
        },
      });

      return tx.patient.update({
        where: { id: existing.id },
        data: {
          ...patientPayload,
          phone: updatedUser.phone,
        },
        select: {
          id: true,
          patientId: true,
          fullname: true,
          phone: true,
          email: true,
          userId: true,
        },
      });
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const targets = getUniqueConstraintTargets(error);

      if (targets.some((t) => t.includes("phone"))) {
        throw new PatientConflictError(
          "phone",
          "A user or patient with this phone number already exists."
        );
      }
      if (targets.some((t) => t.includes("email"))) {
        throw new PatientConflictError(
          "email",
          "An account with this email address already exists."
        );
      }
    }

    throw error;
  }
}
