import { z } from "zod";
import { institutionalIdSchema, passwordSchema } from "./auth";

export const updateProfileSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100, "Full name is too long."),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  institutionalId: z
    .union([institutionalIdSchema, z.literal(""), z.null(), z.undefined()])
    .transform((val) =>
      val && val.trim().length > 0 ? val.trim().toUpperCase() : null
    ),
  currentPassword: z
    .union([z.string().max(128), z.null(), z.undefined()])
    .transform((val) => (val && val.length > 0 ? val : undefined)),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string()
      .min(1, "Current password is required.")
      .max(128),
    newPassword: passwordSchema,
    confirmNewPassword: z.string().max(128).optional(),
  })
  .refine(
    (data) =>
      data.confirmNewPassword === undefined ||
      data.newPassword === data.confirmNewPassword,
    {
      message: "New password and confirmation do not match.",
      path: ["confirmNewPassword"],
    }
  )
  .refine((data) => data.newPassword !== data.currentPassword, {
    message: "New password must be different from your current password.",
    path: ["newPassword"],
  });
