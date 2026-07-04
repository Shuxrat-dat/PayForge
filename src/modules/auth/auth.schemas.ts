import { z } from 'zod';

const password = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128)
  .regex(/[a-zA-Z]/, 'Password must contain a letter')
  .regex(/[0-9]/, 'Password must contain a digit');

export const registerBody = z.object({
  email: z.string().email().max(320),
  password,
  firstName: z.string().min(1).max(80),
  lastName: z.string().min(1).max(80),
});

export const loginBody = z.object({
  email: z.string().email().max(320),
  password: z.string().min(1).max(128),
});

export const refreshBody = z.object({
  refreshToken: z.string().min(1).optional(),
});

export const emailBody = z.object({
  email: z.string().email().max(320),
});

export const verifyEmailBody = z.object({
  token: z.string().min(16).max(128),
});

export const resetPasswordBody = z.object({
  token: z.string().min(16).max(128),
  password,
});

export const changePasswordBody = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: password,
});

export const updateProfileBody = z
  .object({
    firstName: z.string().min(1).max(80),
    lastName: z.string().min(1).max(80),
  })
  .partial();

export type RegisterBody = z.infer<typeof registerBody>;
export type LoginBody = z.infer<typeof loginBody>;
