import { z } from 'zod';

export const loginSchema = z.object({
  email: z.string().trim().min(1).max(320),
  password: z.string().min(1).max(1024),
});

export const refreshSchema = z.object({ refresh_token: z.string().trim().min(1).max(4096) });

export const profileSchema = z.object({
  username: z.string().trim().min(1).max(80).optional(),
  email: z.string().trim().email().max(320).optional(),
  nickname: z.string().trim().max(120).optional(),
  avatar: z.string().trim().max(1000).optional(),
  bio: z.string().trim().max(2000).optional(),
  url: z.string().trim().max(1000).optional(),
  password: z.string().max(1024).optional(),
  verify_code: z.string().trim().max(20).optional(),
});

export const passwordChangeSchema = z.object({
  old_password: z.string().min(1).max(1024).optional(),
  oldPassword: z.string().min(1).max(1024).optional(),
  current_password: z.string().min(1).max(1024).optional(),
  currentPassword: z.string().min(1).max(1024).optional(),
  new_password: z.string().min(8).max(1024).optional(),
  newPassword: z.string().min(8).max(1024).optional(),
  verify_code: z.string().trim().min(1).max(20).optional(),
  verifyCode: z.string().trim().min(1).max(20).optional(),
}).refine((body) => body.old_password || body.oldPassword || body.current_password || body.currentPassword, '当前密码不能为空')
  .refine((body) => body.new_password || body.newPassword, '新密码至少需要 8 个字符')
  .refine((body) => body.verify_code || body.verifyCode, '验证码不能为空');

export const forgotPasswordSchema = z.object({ email: z.string().trim().email().max(320) });

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(32).max(128).optional(),
  reset_token: z.string().trim().min(32).max(128).optional(),
  password: z.string().min(8).max(1024).optional(),
  new_password: z.string().min(8).max(1024).optional(),
  newPassword: z.string().min(8).max(1024).optional(),
}).refine((body) => body.token || body.reset_token, '重置令牌不能为空')
  .refine((body) => body.password || body.new_password || body.newPassword, '新密码至少需要 8 个字符');
