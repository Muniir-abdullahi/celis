"use server";
import { adminMutation } from "~/lib/admin-mutation";
import { representativeCodeSchema } from "~/lib/marketing";
import { resolveRegistrationRepresentative } from "./marketing-registration.server";

export async function checkRepresentativeCode(input: unknown) {
  return adminMutation(async () => {
    const row = await resolveRegistrationRepresentative(representativeCodeSchema.parse(input));
    return { code: row!.code, name: row!.name };
  });
}
