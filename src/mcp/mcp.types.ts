import { UserRole } from '../users/entities/user.entity';

export interface McpAuthContext {
  userId: string;
  role: UserRole;
  schoolId: string | null;
  classIds: string[];
  sectionIds: string[];
  authType: 'jwt' | 'api_key';
  name: string;
  email?: string;
}
