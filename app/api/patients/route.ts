import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getCurrentUser } from "@/lib/auth";
import { createEntityDashboardLog } from "@/lib/dashboardLog";
import {
  mapPatientZodErrors,
  patientCreateSchema,
  patientUpdateSchema,
} from "@/lib/patientFormHelpers";
import {
  createPatientWithUserAccount,
  PatientConflictError,
  PatientNotFoundError,
  PatientServiceConfigError,
  updatePatientWithUserSync,
} from "@/lib/patientService";
import prisma from "@/lib/prisma";
import { notifyAdminDashboard } from "@/lib/pusher";

const ITEMS_PER_PAGE = 8;
const STAFF_ROLES = new Set(["RECEPTIONIST", "DOCTOR", "ADMIN", "SUPER_ADMIN"]);
const EDITOR_ROLES = new Set(["RECEPTIONIST", "ADMIN", "SUPER_ADMIN"]);

export async function GET(request: NextRequest) {
  try {
    const tokenUser = await getCurrentUser();

    if (!tokenUser) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (!STAFF_ROLES.has(tokenUser.role)) {
      return NextResponse.json(
        { error: "Forbidden. Staff privileges required." },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const requestedPage = Number(searchParams.get("page"));
    const currentPage =
      Number.isInteger(requestedPage) && requestedPage > 0
        ? requestedPage
        : 1;

    const totalPatients = await prisma.patient.count();
    const totalPages = Math.max(1, Math.ceil(totalPatients / ITEMS_PER_PAGE));
    const safeCurrentPage = Math.min(currentPage, totalPages);

    const patients = await prisma.patient.findMany({
      orderBy: { createdAt: "desc" },
      skip: (safeCurrentPage - 1) * ITEMS_PER_PAGE,
      take: ITEMS_PER_PAGE,
      include: {
        appointments: {
          orderBy: { date: "desc" },
          take: 1,
          select: {
            date: true,
            startTime: true,
            status: true,
          },
        },
      },
    });

    const serializedPatients = patients.map((patient) => ({
      id: patient.id,
      patientId: patient.patientId,
      fullname: patient.fullname,
      gender: patient.gender,
      dateOfBirth: patient.dateOfBirth?.toISOString() ?? null,
      age: patient.age,
      phone: patient.phone,
      email: patient.email,
      address: patient.address,
      bloodGroup: patient.bloodGroup,
      profileImage: patient.profileImage,
      createdAt: patient.createdAt.toISOString(),
      emergencyName: patient.emergencyName,
      emergencyPhone: patient.emergencyPhone,
      relationship: patient.relationship,
      allergies: patient.allergies,
      appointments: patient.appointments.map((a) => ({
        date: a.date.toISOString(),
        startTime: a.startTime.toISOString(),
        status: a.status,
      })),
    }));

    return NextResponse.json({
      patients: serializedPatients,
      total: totalPatients,
      currentPage: safeCurrentPage,
      totalPages,
      itemsPerPage: ITEMS_PER_PAGE,
    });
  } catch (error) {
    console.error("Error fetching patients:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const tokenUser = await getCurrentUser();

    if (!tokenUser) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (tokenUser.role !== "RECEPTIONIST") {
      return NextResponse.json(
        { ok: false, error: "Forbidden. Only authorized receptionists can register patients." },
        { status: 403 }
      );
    }

    const receptionist = await prisma.receptionist.findUnique({
      where: { userId: tokenUser.id },
      select: { id: true, isActive: true },
    });

    if (!receptionist || !receptionist.isActive) {
      return NextResponse.json(
        { ok: false, error: "Forbidden. Active receptionist account required." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload." },
        { status: 400 }
      );
    }

    const parsed = patientCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: "Validation failed.",
          fieldErrors: mapPatientZodErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const patient = await createPatientWithUserAccount(parsed.data);

    revalidatePath(`/receptionist/${tokenUser.id}/patients`);
    await createEntityDashboardLog({
      type: "patient",
      message: `Patient ${patient.fullname} (${patient.patientId}) was added.`,
      entityId: patient.patientId,
    });
    await notifyAdminDashboard({
      type: "patient-added",
      patientId: patient.patientId,
    });

    return NextResponse.json(
      {
        ok: true,
        patient,
        message: `Patient registered successfully as ${patient.patientId}.`,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof PatientConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: error.message,
          fieldErrors: { [error.field]: error.message },
        },
        { status: 409 }
      );
    }

    if (error instanceof PatientServiceConfigError) {
      console.error(error.message);
      return NextResponse.json(
        { ok: false, error: "Server configuration error." },
        { status: 500 }
      );
    }

    console.error("Error creating patient:", error);
    return NextResponse.json(
      { ok: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const tokenUser = await getCurrentUser();

    if (!tokenUser) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    if (!EDITOR_ROLES.has(tokenUser.role)) {
      return NextResponse.json(
        { ok: false, error: "Forbidden. Staff privileges required." },
        { status: 403 }
      );
    }

    if (tokenUser.role === "RECEPTIONIST") {
      const receptionist = await prisma.receptionist.findUnique({
        where: { userId: tokenUser.id },
        select: { id: true, isActive: true },
      });

      if (!receptionist || !receptionist.isActive) {
        return NextResponse.json(
          { ok: false, error: "Forbidden. Active receptionist account required." },
          { status: 403 }
        );
      }
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload." },
        { status: 400 }
      );
    }

    const parsed = patientUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          ok: false,
          error: "Validation failed.",
          fieldErrors: mapPatientZodErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const patient = await updatePatientWithUserSync(parsed.data);

    revalidatePath(`/receptionist/${tokenUser.id}/patients`);
    revalidatePath(`/patientprofile/${patient.id}`);
    revalidatePath(`/patient/${patient.userId}/profile`);
    revalidatePath(`/patient/${patient.userId}/dashboard`);

    return NextResponse.json({
      ok: true,
      patient,
      message: `Patient ${patient.patientId} updated successfully.`,
    });
  } catch (error) {
    if (error instanceof PatientNotFoundError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: 404 }
      );
    }

    if (error instanceof PatientConflictError) {
      return NextResponse.json(
        {
          ok: false,
          error: error.message,
          fieldErrors: { [error.field]: error.message },
        },
        { status: 409 }
      );
    }

    console.error("Error updating patient:", error);
    return NextResponse.json(
      { ok: false, error: "Internal server error" },
      { status: 500 }
    );
  }
}
