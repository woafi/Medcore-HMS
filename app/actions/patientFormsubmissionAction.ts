"use server";

import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { createEntityDashboardLog } from "@/lib/dashboardLog";
import {
  emptyPatientFieldErrors,
  emptyPatientFormValues,
  extractPatientFormValues,
  mapPatientZodErrors,
  patientCreateSchema,
  type PatientFormState,
} from "@/lib/patientFormHelpers";
import {
  createPatientWithUserAccount,
  PatientConflictError,
  PatientServiceConfigError,
} from "@/lib/patientService";
import prisma from "@/lib/prisma";
import { notifyAdminDashboard } from "@/lib/pusher";

export async function patientFormsubmissionAction(
  prevState: PatientFormState,
  formData: FormData
): Promise<PatientFormState> {
  void prevState;
  const raw = Object.fromEntries(formData);
  const values = extractPatientFormValues(raw);

  const currentUser = await getCurrentUser();
  if (!currentUser || currentUser.role !== "RECEPTIONIST") {
    return {
      success: false,
      message: "Unauthorized. Only authorized receptionists can register patients.",
      fieldErrors: { ...emptyPatientFieldErrors },
      values,
    };
  }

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

  const result = patientCreateSchema.safeParse(raw);

  if (!result.success) {
    return {
      success: false,
      message: "Please fix the highlighted patient details.",
      fieldErrors: mapPatientZodErrors(result.error),
      values,
    };
  }

  try {
    const patient = await createPatientWithUserAccount(result.data);

    revalidatePath(`/receptionist/${currentUser.id}/patients`);
    if (
      result.data.receptionistId &&
      result.data.receptionistId !== currentUser.id
    ) {
      revalidatePath(`/receptionist/${result.data.receptionistId}/patients`);
    }

    await createEntityDashboardLog({
      type: "patient",
      message: `Patient ${patient.fullname} (${patient.patientId}) was added.`,
      entityId: patient.patientId,
    });

    await notifyAdminDashboard({
      type: "patient-added",
      patientId: patient.patientId,
    });

    return {
      success: true,
      message: `Patient registered successfully as ${patient.patientId}.`,
      fieldErrors: { ...emptyPatientFieldErrors },
      values: { ...emptyPatientFormValues },
    };
  } catch (error) {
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

    if (error instanceof PatientServiceConfigError) {
      console.error(error.message);
      return {
        success: false,
        message: "Patient account setup is not configured on the server.",
        fieldErrors: { ...emptyPatientFieldErrors },
        values,
      };
    }

    console.error("patientFormsubmissionAction error:", error);

    return {
      success: false,
      message: "Could not register this patient. Please try again.",
      fieldErrors: { ...emptyPatientFieldErrors },
      values,
    };
  }
}
