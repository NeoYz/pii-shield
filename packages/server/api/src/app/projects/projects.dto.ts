import { IsIn, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { PROJECT_ROLES, ProjectRole } from './projects.models';

export class CreateProjectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  displayName!: string;
}

export class AddProjectMemberDto {
  @IsUUID()
  userId!: string;

  @IsIn(PROJECT_ROLES)
  role!: ProjectRole;
}
