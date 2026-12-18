import { IsEmail, IsIn, IsString, MaxLength, MinLength } from 'class-validator';
import { USER_ROLES, UserRole } from '../users/users.models';

export class CreateInvitationDto {
  @IsEmail()
  email!: string;

  @IsIn(USER_ROLES)
  role!: UserRole;
}

export class AcceptInvitationDto {
  @IsString()
  @MinLength(10)
  token!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  password!: string;
}
