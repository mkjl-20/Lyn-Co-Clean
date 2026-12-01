import { createContext } from "react";
import type { Session, User } from "@supabase/supabase-js";

export type UserRole = "admin" | "staff";

export type StaffRole = string;

export interface Profile {
  id: string;
  username: string;
  full_name: string | null;
  account_role: UserRole;
  staff_role: StaffRole | null;
  contact_phone: string | null;
  is_active: boolean;
  must_change_password: boolean;
}

export interface CurrentUser {
  id: string;
  username: string;
  fullName: string;
  accountRole: UserRole;
  staffRole: StaffRole | null;
  isActive: boolean;
  mustChangePassword: boolean;
  email: string;
  contactPhone: string;
  contactEmail: string;
  avatarUrl: string;
}

export interface ProfileUpdate {
  fullName: string;
  contactPhone: string;
  contactEmail: string;
  avatarFile?: File | null;
  removeAvatar?: boolean;
}

export interface LoginCredentials {
  username: string;
  password: string;
}

export interface LoginResult {
  accountRole: UserRole;
}

export interface AuthContextValue {
  user: User | null;
  currentUser: CurrentUser | null;
  session: Session | null;
  profile: Profile | null;
  role: UserRole | null;
  loading: boolean;
  loginWithUsername: (credentials: LoginCredentials) => Promise<LoginResult>;
  updateCurrentProfile: (update: ProfileUpdate) => Promise<string | null>;
  logout: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | undefined>(undefined);
