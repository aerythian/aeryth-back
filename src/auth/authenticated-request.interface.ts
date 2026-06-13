import { Request } from 'express';
import { UserRole } from '../entities/user.entity';

export interface AuthenticatedUser {
  userId: string;
  employeeId: string | null;
  email: string;
  role: UserRole;
  orgId: string | null;
}

export interface AuthenticatedRequest extends Request {
  user: AuthenticatedUser;
}
