"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import {
  emptyPatientFieldErrors,
  extractPatientFormValues,
  mapPatientZodErrors,
  patientUpdateSchema,
  type PatientFormState,
} from "@/lib/patientFormHelpers";
import {
  PatientConflictError,
  PatientNotFoundError,
  updatePatientWithUserSync,
} from "@/lib/patientService";
import prisma from "@/lib/prisma";

export type FormState = PatientFormState;

const ALLOWED_EDITOR_ROLES = new Set(["RECEPTIONIST", "ADMIN", "SUPER_ADMIN"]);

export async function patientEditFormsubmissionAction(
  prevState: PatientFormState,
  formData: FormData
): Promise<PatientFormState> {
  void prevState;
  const raw = Object.fromEntries(formData);
  const values = extractPatientFormValues(raw);

  const currentUser = await getCurrentUser();
  if (!currentUser || !ALLOWED_EDITOR_ROLES.has(currentUser.role)) {
    return {
      success: false,
      message: "Unauthorized. Staff privileges required to update patients.",
      fieldErrors: { ...emptyPatientFieldErrors },
      values,
    };
  }

  if (currentUser.role === "RECEPTIONIST") {
    const receptionist = await prisma.receptionist.findUnique({
      where: { userId: currentUser.id },
      select: { id: true, isActive: true },
    });

    if (!receptionist || !receptionist.isActive) {
      return {
        success: false,
        message: "Unauthorized. Active receptionist account required.",
        fieldErrors: { ...emptyPatientFieldErrors },
        values,
      };
    }
  }

  const result = patientUpdateSchema.safeParse(raw);

  if (!result.success) {
    return {
      success: false,
      message: "Please fix the highlighted patient details.",
      fieldErrors: mapPatientZodErrors(result.error),
      values,
    };
  }

  try {
    const patient = await updatePatientWithUserSync(result.data);

    revalidatePath(`/receptionist/${currentUser.id}/patients`);
    if (
      result.data.receptionistId &&
      result.data.receptionistId !== currentUser.id
    ) {
      revalidatePath(`/receptionist/${result.data.receptionistId}/patients`);
    }
    revalidatePath(`/patientprofile/${patient.id}`);
    revalidatePath(`/patient/${patient.userId}/profile`);
    revalidatePath(`/patient/${patient.userId}/dashboard`);

    return {
      success: true,
      message: `Patient ${patient.patientId} updated successfully.`,
      fieldErrors: { ...emptyPatientFieldErrors },
      values,
    };
  } catch (error) {
    if (error instanceof PatientNotFoundError) {
      return {
        success: false,
        message: error.message,
        fieldErrors: { ...emptyPatientFieldErrors },
        values,
      };
    }

    if (error instanceof PatientConflictError) {
      return {
        success: false,
        message: error.message,
        fieldErrors: {
          ...emptyPatientFieldErrors,
          [error.field]: error.message,
        },
        values,
      };
    }

    console.error("patientEditFormsubmissionAction error:", error);

    return {
      success: false,
      message: "Could not update this patient. Please try again.",
      fieldErrors: { ...emptyPatientFieldErrors },
      values,
    };
  }
}
