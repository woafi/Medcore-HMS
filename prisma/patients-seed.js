/* eslint-disable @typescript-eslint/no-require-imports */
// prisma/patients-seed.js

const { PrismaClient, Role, Gender, BloodGroup } = require("@prisma/client");
const bcrypt = require("bcryptjs");

if (!process.env.PATIENT_PASSWORD || !process.env.DATABASE_URL) {
  try {
    process.loadEnvFile?.(".env");
  } catch {
    // Ignore when .env is absent or already loaded by Prisma/Node
  }
}

// =========================
// CONSTANTS
// =========================

const patientProfiles = [
  {
    fullname: "Rahim",
    age: 34,
    gender: Gender.MALE,
    address: "Dhaka, Bangladesh",
    bloodGroup: BloodGroup.O_Positive,
    allergies: "Dust Allergy",
    emergencyName: "Karim",
    emergencyPhone: "01711111111",
    relationship: "Brother",
  },
  {
    fullname: "Karim",
    age: 41,
    gender: Gender.MALE,
    address: "Chattogram, Bangladesh",
    bloodGroup: BloodGroup.A_Positive,
    allergies: null,
    emergencyName: "Rahim",
    emergencyPhone: "01822222222",
    relationship: "Brother",
  },
  {
    fullname: "Sakib",
    age: 29,
    gender: Gender.MALE,
    address: "Sylhet, Bangladesh",
    bloodGroup: BloodGroup.B_Positive,
    allergies: "Pollen Allergy",
    emergencyName: "Hasan",
    emergencyPhone: "01933333333",
    relationship: "Father",
  },
  {
    fullname: "Tamim",
    age: 52,
    gender: Gender.MALE,
    address: "Khulna, Bangladesh",
    bloodGroup: BloodGroup.AB_Positive,
    allergies: null,
    emergencyName: "Nabila",
    emergencyPhone: "01711111111",
    relationship: "Spouse",
  },
  {
    fullname: "Ayesha",
    age: 26,
    gender: Gender.FEMALE,
    address: "Rajshahi, Bangladesh",
    bloodGroup: BloodGroup.O_Negative,
    allergies: "Penicillin Allergy",
    emergencyName: "Fatema",
    emergencyPhone: "01822222222",
    relationship: "Sister",
  },
  {
    fullname: "Fatema",
    age: 38,
    gender: Gender.FEMALE,
    address: "Dhaka, Bangladesh",
    bloodGroup: BloodGroup.A_Negative,
    allergies: null,
    emergencyName: "Ayesha",
    emergencyPhone: "01933333333",
    relationship: "Sister",
  },
  {
    fullname: "Nusrat",
    age: 31,
    gender: Gender.FEMALE,
    address: "Chattogram, Bangladesh",
    bloodGroup: BloodGroup.B_Negative,
    allergies: "Food Allergy",
    emergencyName: "Tanvir",
    emergencyPhone: "01711111111",
    relationship: "Spouse",
  },
  {
    fullname: "Mim",
    age: 23,
    gender: Gender.FEMALE,
    address: "Sylhet, Bangladesh",
    bloodGroup: BloodGroup.O_Positive,
    allergies: null,
    emergencyName: "Jannat",
    emergencyPhone: "01822222222",
    relationship: "Mother",
  },
  {
    fullname: "Hasan",
    age: 45,
    gender: Gender.MALE,
    address: "Khulna, Bangladesh",
    bloodGroup: BloodGroup.AB_Negative,
    allergies: "Dust Allergy",
    emergencyName: "Rafi",
    emergencyPhone: "01933333333",
    relationship: "Son",
  },
  {
    fullname: "Jannat",
    age: 36,
    gender: Gender.FEMALE,
    address: "Rajshahi, Bangladesh",
    bloodGroup: BloodGroup.A_Positive,
    allergies: null,
    emergencyName: "Mim",
    emergencyPhone: "01711111111",
    relationship: "Daughter",
  },
];

function deterministicDateOfBirth(age, index) {
  const year = new Date().getFullYear() - age;
  const month = index % 12;
  const day = (index * 2 + 5) % 28 + 1;
  return new Date(Date.UTC(year, month, day));
}

// =========================
// IDEMPOTENT PATIENT SEEDER
// =========================

async function seedPatients(prismaClient) {
  console.log("🧑 Seeding patients...");

  const PATIENT_PASSWORD = process.env.PATIENT_PASSWORD?.trim();

  if (!PATIENT_PASSWORD) {
    throw new Error("PATIENT_PASSWORD is not defined in the .env file");
  }

  const hashedPatientPassword = await bcrypt.hash(PATIENT_PASSWORD, 12);

  for (let i = 0; i < patientProfiles.length; i++) {
    const profile = patientProfiles[i];
    const patientId = `PAT-${String(i + 1).padStart(3, "0")}`;
    // Index 0 produces "01600543210", matching DEMO_PATIENT_PHONE in .env
    const phone = `016${String(i).padStart(2, "0")}54321${i}`;
    const email = `patient${i + 1}@hms.com`;
    const dateOfBirth = deterministicDateOfBirth(profile.age, i);

    const patientData = {
      patientId,
      fullname: profile.fullname,
      dateOfBirth,
      age: profile.age,
      gender: profile.gender,
      phone,
      email,
      address: profile.address,
      bloodGroup: profile.bloodGroup,
      allergies: profile.allergies,
      emergencyName: profile.emergencyName,
      emergencyPhone: profile.emergencyPhone,
      relationship: profile.relationship,
      isActive: true,
    };

    await prismaClient.$transaction(async (tx) => {
      const existingPatient = await tx.patient.findFirst({
        where: {
          OR: [{ patientId }, { phone }],
        },
        select: {
          id: true,
          userId: true,
        },
      });

      if (existingPatient) {
        await tx.user.update({
          where: { id: existingPatient.userId },
          data: {
            email,
            phone,
            password: hashedPatientPassword,
            role: Role.PATIENT,
          },
        });

        await tx.patient.update({
          where: { id: existingPatient.id },
          data: patientData,
        });
        return;
      }

      const existingUser = await tx.user.findFirst({
        where: {
          OR: [{ phone }, { email }],
        },
        select: { id: true },
      });

      if (existingUser) {
        await tx.user.update({
          where: { id: existingUser.id },
          data: {
            email,
            phone,
            password: hashedPatientPassword,
            role: Role.PATIENT,
          },
        });

        await tx.patient.upsert({
          where: { userId: existingUser.id },
          update: patientData,
          create: {
            ...patientData,
            userId: existingUser.id,
          },
        });
        return;
      }

      await tx.patient.create({
        data: {
          ...patientData,
          user: {
            create: {
              email,
              password: hashedPatientPassword,
              phone,
              role: Role.PATIENT,
            },
          },
        },
      });
    });
  }

  console.log("✅ Patients seeded successfully!");
}

async function main() {
  const prisma = new PrismaClient();
  try {
    await seedPatients(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

module.exports = { seedPatients };
