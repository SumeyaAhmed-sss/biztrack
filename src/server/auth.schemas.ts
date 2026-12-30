import { z } from "zod";

export const CURRENCIES = ["ETB", "USD", "EUR"] as const;

const password = z.string().min(8, "Use at least 8 characters").max(128, "Password is too long");

const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9 ]{9,15}$/, "Enter a valid phone number, e.g. 0911234567");

export const registerSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(255),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  phone,
  businessName: z.string().trim().min(2, "Enter your business name").max(255),
  currency: z.enum(CURRENCIES).default("ETB"),
  password,
});

export const signInSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  password: z.string().min(1, "Enter your password"),
});

export const createCashierSchema = z.object({
  name: z.string().trim().min(2, "Enter the cashier's name").max(255),
  email: z.string().trim().toLowerCase().email("Enter a valid email"),
  phone: phone.optional().or(z.literal("")),
  password,
});

export const resetCashierPasswordSchema = z.object({ id: z.string().min(1), password });

export const profileSchema = z.object({
  name: z.string().trim().min(2, "Enter your full name").max(255),
  phone: phone.optional().or(z.literal("")),
});

export const businessSchema = z.object({
  name: z.string().trim().min(2, "Enter your business name").max(255),
  currency: z.enum(CURRENCIES),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Enter your current password"),
    newPassword: password,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match",
  });

export const resetPasswordSchema = z
  .object({ newPassword: password, confirmPassword: z.string() })
  .refine((v) => v.newPassword === v.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match",
  });
