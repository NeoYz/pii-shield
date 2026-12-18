import { IsEmail, IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { USER_ROLES, UserRole } from './users.models';

export class CreateUserDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsIn(USER_ROLES)
  role!: UserRole;
}

export class UpdateRoleDto {
  @IsIn(USER_ROLES)
  role!: UserRole;
}

export class UpdateStatusDto {
  @IsIn(['active', 'disabled'])
  status!: 'active' | 'disabled';
}
